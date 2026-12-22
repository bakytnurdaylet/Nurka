"""Голос + синтезированные звуки механизма. python sfx.py voice.wav out.wav"""
import numpy as np,wave,subprocess,sys
SR=48000;D=20.6;N=int(SR*D);rng=np.random.default_rng(1);fx=np.zeros(N)
raw=subprocess.run(['ffmpeg','-v','error','-i',sys.argv[1],'-ar',str(SR),'-ac','1','-f','f32le','-'],capture_output=True,check=True).stdout
v=np.frombuffer(raw,np.float32).astype(float);voice=np.zeros(N);voice[:min(N,len(v))]=v[:N]
def add(t,x,g):
    i=int(t*SR);x=x[:N-i];fx[i:i+len(x)]+=x*g
def click(fs=(1900,3300,5200),dec=55,L=.12,noise=.6):
    t=np.arange(int(L*SR))/SR;return sum(np.sin(2*np.pi*f*t)*np.exp(-t*dec*(1+i*.4)) for i,f in enumerate(fs))/3+noise*rng.normal(size=t.size)*np.exp(-t*220)
def band(x,lo,hi):
    F=np.fft.rfft(x);f=np.fft.rfftfreq(x.size,1/SR);F[(f<lo)|(f>hi)]=0;return np.fft.irfft(F,x.size)
def slide(L):
    n=int(L*SR);x=band(rng.normal(size=n),900,5000);return x*np.sin(np.linspace(0,np.pi,n))**.7
def shot(L=1.1,k=1):
    t=np.arange(int(L*SR))/SR;return band(rng.normal(size=t.size),60,3500*k)*np.exp(-t*9)*1.6+np.sin(2*np.pi*(55*t+18*(1-np.exp(-t*14))))*np.exp(-t*7)
def ting(t0):
    t=np.arange(int(.5*SR))/SR;add(t0,sum(np.sin(2*np.pi*f*t)*np.exp(-t*d) for f,d in((3900,9),(6100,13),(8300,18)))/3,.10)
def whoosh(L):
    n=int(L*SR);return band(rng.normal(size=n),150,1400)*np.sin(np.linspace(0,np.pi,n))**2
add(.7,whoosh(.8),.25);add(17.6,whoosh(.8),.25)
add(2.0,click((900,1700,2600),40),.45)
add(3.6,slide(.6),.12);add(4.18,click((700,1500,2600),45),.4);add(4.5,slide(.45),.14);add(4.97,click((520,1200,2300),35),.55)
add(6.93,click((2500,4100),90,.05),.3);add(7.24,click((1300,2900,4700),60),.55);add(7.42,whoosh(1.1),.35)
add(10.33,shot(),.5);add(11.1,slide(.8),.1);add(11.93,click((600,1400,2500),40),.4);ting(12.0);ting(12.9)
add(13.65,slide(1.2),.09);add(14.88,click((520,1200,2300),35),.5)
add(16.08,click((1300,2900,4700),60),.35);add(16.12,shot(.9),.45);add(16.3,click((600,1400,2500),40),.35);ting(16.45);add(16.56,click((520,1200,2300),35),.45)
add(18.45,click((700,1500),50),.3)
y=voice*1.15+fx*.55;y=np.tanh(y*1.05);y*=.89/np.abs(y).max()
w=wave.open(sys.argv[2],'wb');w.setnchannels(1);w.setsampwidth(2);w.setframerate(SR);w.writeframes((y*32767).astype('<i2').tobytes());w.close()
