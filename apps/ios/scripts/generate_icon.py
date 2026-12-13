"""Draws the SocialBot icon (indigo-violet gradient, two chat bubbles with a spark) -> AppIcon-1024.png."""
import os
from PIL import Image, ImageDraw, ImageFilter

OUT = os.path.join(os.path.dirname(__file__), "..", "SocialBot", "Assets.xcassets", "AppIcon.appiconset", "AppIcon-1024.png")
S = 2048
top, bot = (99, 102, 241), (168, 85, 247)
grad = Image.linear_gradient("L").resize((S, S))
img = Image.composite(Image.new("RGB", (S, S), bot), Image.new("RGB", (S, S), top), grad).convert("RGBA")
glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
ImageDraw.Draw(glow).ellipse([S * .05, -S * .25, S * .95, S * .45], fill=(255, 255, 255, 70))
img = Image.alpha_composite(img, glow.filter(ImageFilter.GaussianBlur(200)))

layer = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(layer)
w = (255, 255, 255, 255)
d.rounded_rectangle([S * .16, S * .22, S * .66, S * .56], int(S * .09), fill=w)
d.polygon([(S * .26, S * .54), (S * .36, S * .54), (S * .22, S * .66)], fill=w)
d.rounded_rectangle([S * .40, S * .46, S * .84, S * .76], int(S * .08), fill=(255, 255, 255, 215))
d.polygon([(S * .70, S * .74), (S * .78, S * .74), (S * .80, S * .85)], fill=(255, 255, 255, 215))
shadow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
shadow.paste((30, 20, 90, 120), mask=layer.split()[3])
img = Image.alpha_composite(img, shadow.filter(ImageFilter.GaussianBlur(50)))
img = Image.alpha_composite(img, layer)
d = ImageDraw.Draw(img)
for i, x in enumerate([.30, .41, .52]):
    d.ellipse([S * (x - .035), S * (.39 - .035), S * (x + .035), S * (.39 + .035)], fill=(99, 102, 241, 255))
cx, cy, r = S * .80, S * .20, S * .09
d.polygon([(cx, cy - r), (cx + r * .25, cy - r * .25), (cx + r, cy), (cx + r * .25, cy + r * .25),
           (cx, cy + r), (cx - r * .25, cy + r * .25), (cx - r, cy), (cx - r * .25, cy - r * .25)], fill=(253, 224, 71, 255))
img = img.convert("RGB").resize((1024, 1024), Image.LANCZOS)
os.makedirs(os.path.dirname(OUT), exist_ok=True)
img.save(OUT, "PNG")
print("wrote", OUT)
