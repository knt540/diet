"""icons/icon-192.png と icon-512.png を作る（Pillow が必要）。"""
from PIL import Image, ImageDraw
def make(size, path):
    img = Image.new("RGB", (size, size), "#10b981")
    d = ImageDraw.Draw(img)
    s = size / 512
    # 天びん風のマーク（収支）
    d.rectangle([248*s, 130*s, 264*s, 390*s], fill="white")
    d.rectangle([150*s, 380*s, 362*s, 400*s], fill="white")
    d.rectangle([120*s, 170*s, 392*s, 186*s], fill="white")
    for cx in (140, 372):
        d.pieslice([(cx-62)*s, (200-40)*s, (cx+62)*s, (200+62)*s], 0, 180, fill="white")
    img.save(path)
make(192, "icons/icon-192.png"); make(512, "icons/icon-512.png")
