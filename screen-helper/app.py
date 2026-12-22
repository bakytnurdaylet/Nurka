"""Ctrl+Shift+A -> выделить кусок экрана -> ответ Claude в окне."""
import base64
import io
import queue
import sys
import threading
import tkinter as tk
from tkinter.scrolledtext import ScrolledText

import anthropic
from PIL import ImageGrab, ImageTk
from pynput import keyboard

HOTKEY = "<ctrl>+<shift>+a"
PROMPT = ("На снимке экрана вопрос, задача или ошибка. Ответь по-русски: "
          "сначала сам ответ, потом коротко объясни почему.")


def ask_claude(image):
    buf = io.BytesIO()
    image.save(buf, format="PNG")
    response = anthropic.Anthropic().beta.messages.create(
        model="claude-opus-5-6",
        max_tokens=16000,
        output_config={"effort": "medium"},
        betas=["server-side-fallback-2026-07-01"],
        fallbacks="default",  # при отказе модели запрос уйдёт на запасную
        messages=[{"role": "user", "content": [
            {"type": "image", "source": {
                "type": "base64", "media_type": "image/png",
                "data": base64.standard_b64encode(buf.getvalue()).decode()}},
            {"type": "text", "text": PROMPT},
        ]}],
    )
    if response.stop_reason == "refusal":
        return "Модель отказалась отвечать на этот снимок."
    return "".join(b.text for b in response.content if b.type == "text")


class App:
    def __init__(self):
        self.events = queue.Queue()  # tkinter можно трогать только из главного потока
        self.overlay = None
        self.root = tk.Tk()
        self.root.title("Помощник по экрану")
        self.root.geometry("520x420")
        tk.Button(self.root, text="Выделить область (Ctrl+Shift+A)",
                  command=self.select).pack(fill="x", padx=8, pady=8)
        self.text = ScrolledText(self.root, wrap="word", font=("Segoe UI", 11))
        self.text.pack(fill="both", expand=True, padx=8, pady=(0, 8))
        keyboard.GlobalHotKeys({HOTKEY: lambda: self.events.put(("select", None))}).start()
        self.poll()

    def poll(self):
        while not self.events.empty():
            kind, value = self.events.get()
            if kind == "select":
                self.select()
            else:
                self.show(value)
        self.root.after(100, self.poll)

    def show(self, message):
        self.text.delete("1.0", "end")
        self.text.insert("1.0", message)
        self.root.deiconify()
        self.root.lift()

    def select(self):
        if self.overlay:
            return
        self.root.withdraw()  # чтобы наше окно не попало в снимок
        self.overlay = tk.Toplevel(self.root)
        self.overlay.withdraw()
        self.root.after(250, self.capture)

    def capture(self):
        shot = ImageGrab.grab()  # только основной монитор
        win = self.overlay
        win.attributes("-fullscreen", True)
        win.attributes("-topmost", True)
        canvas = tk.Canvas(win, cursor="cross", highlightthickness=0)
        canvas.pack(fill="both", expand=True)
        win.photo = ImageTk.PhotoImage(shot)
        canvas.create_image(0, 0, image=win.photo, anchor="nw")
        start = []

        def press(e):
            start[:] = [e.x, e.y]
            canvas.create_rectangle(e.x, e.y, e.x, e.y, outline="red", width=2, tags="box")

        def drag(e):
            if start:
                canvas.coords("box", *start, e.x, e.y)

        def release(e):
            if not start:
                return
            x1, x2 = sorted((start[0], e.x))
            y1, y2 = sorted((start[1], e.y))
            self.close_overlay()
            if x2 - x1 < 5 or y2 - y1 < 5:
                return
            self.show("Думаю...")
            crop = shot.crop((x1, y1, x2, y2))
            threading.Thread(target=self.work, args=(crop,), daemon=True).start()

        canvas.bind("<ButtonPress-1>", press)
        canvas.bind("<B1-Motion>", drag)
        canvas.bind("<ButtonRelease-1>", release)
        win.bind("<Escape>", lambda e: self.close_overlay())
        win.deiconify()
        win.focus_force()

    def close_overlay(self):
        self.overlay.destroy()
        self.overlay = None
        self.root.deiconify()

    def work(self, image):
        try:
            answer = ask_claude(image)
        except Exception as error:  # любую ошибку показываем в окне
            answer = f"Ошибка: {error}"
        self.events.put(("answer", answer))


if __name__ == "__main__":
    if sys.platform == "win32":
        import ctypes
        ctypes.windll.shcore.SetProcessDpiAwareness(2)  # иначе при масштабе 125% кадр съезжает
    App().root.mainloop()
