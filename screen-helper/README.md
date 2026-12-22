# Помощник по экрану (Windows)

Ctrl+Shift+A, выделите мышью область, ответ появится в окне. Esc отменяет выделение.

## Установка
1. Поставьте Python с https://python.org (галочка "Add python.exe to PATH").
2. Нужен доступ к Claude API (Claude Console, оплата отдельно от подписки claude.ai):
   `ant auth login` (или задайте ANTHROPIC_API_KEY), ant CLI:
   https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
   Ключ создаётся на https://platform.claude.com, затем в командной строке:
   `setx ANTHROPIC_API_KEY ваш_ключ` (после этого откройте папку заново).
3. Запустите `run.bat` двойным щелчком.

Ключ никому не показывайте. Выделенная часть экрана отправляется в Anthropic,
поэтому не выделяйте пароли и данные карт. Снимается только основной монитор.
