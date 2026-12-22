"""Soranix for iOS: the app icon (1024 x 1024, iOS rounds the corners itself), the logo on the player's dark blue, as the
Android icon (make-icons.py). Made from icons/logo-source.webp (the large logo, on white: the white around it is taken away).
Run from mobile/ios: python3 make-icon.py (needs Pillow). Writes Soranix/Assets.xcassets/AppIcon.appiconset."""
import json
import os
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, '..', '..', 'icons', 'logo-source.webp')
OUT = os.path.join(HERE, 'Soranix', 'Assets.xcassets')
BACK = (12, 28, 38)   # the player's dark blue (as on Android: values/colors_sx.xml)
SIZE, LOGO = 1024, 0.80

logo = Image.open(SRC).convert('RGB')
# the white around the logo (reached from the corners) made see-through; the white inside its black outline stays
mark = (255, 0, 255)
for corner in [(0, 0), (logo.width - 1, 0), (0, logo.height - 1), (logo.width - 1, logo.height - 1)]:
    ImageDraw.floodfill(logo, corner, mark, thresh=60)
rgba = logo.convert('RGBA')
px = rgba.load()
for y in range(rgba.height):
    for x in range(rgba.width):
        if px[x, y][:3] == mark: px[x, y] = (0, 0, 0, 0)

icon = Image.new('RGBA', (SIZE, SIZE), BACK + (255,))
s = round(SIZE * LOGO)
icon.alpha_composite(rgba.resize((s, s), Image.LANCZOS), ((SIZE - s) // 2, (SIZE - s) // 2))

d = os.path.join(OUT, 'AppIcon.appiconset')
os.makedirs(d, exist_ok=True)
icon.convert('RGB').save(os.path.join(d, 'icon-1024.png'))   # (no transparency: iOS refuses an icon with it)
json.dump({'images': [{'filename': 'icon-1024.png', 'idiom': 'universal', 'platform': 'ios', 'size': '1024x1024'}],
           'info': {'author': 'xcode', 'version': 1}}, open(os.path.join(d, 'Contents.json'), 'w'), indent=2)
json.dump({'info': {'author': 'xcode', 'version': 1}}, open(os.path.join(OUT, 'Contents.json'), 'w'), indent=2)
print('icon written')
