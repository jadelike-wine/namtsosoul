from PIL import Image, ImageFilter, ImageDraw
import numpy as np

base = Image.open('brand/packaging/source/hero-base.png').convert('RGBA')
logo = Image.open('brand/packaging/reference/kailashorigin-logo.png').convert('RGBA')

# Turn the ivory wordmark into warm metallic gold leaf, using its own alpha as the mask.
w, h = logo.size
a = np.asarray(logo.getchannel('A'), dtype=np.float32) / 255.0
yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
xn, yn = xx / (w - 1), yy / (h - 1)
light = 0.58 + 0.27 * (1 - 0.5 * xn - 0.5 * yn) + 0.11 * np.exp(-((xn - .6) ** 2 + (yn - .24) ** 2) / .13)
rng = np.random.default_rng(7)
grain = rng.normal(0, 1, (h, w)).astype(np.float32)
grain = (np.asarray(Image.fromarray(np.uint8(np.clip(grain * 20 + 128, 0, 255))).filter(ImageFilter.GaussianBlur(.7)), dtype=np.float32) - 128) / 128
light = np.clip(light + grain * .045, 0, 1)
lo = np.array([154, 113, 61], dtype=np.float32)
hi = np.array([244, 215, 159], dtype=np.float32)
rgb = lo[None, None, :] + (hi - lo)[None, None, :] * light[..., None]
gold = Image.fromarray(np.dstack([np.clip(rgb, 0, 255), a * 255]).astype(np.uint8), 'RGBA')

# Lid-top corners (clockwise from leftmost) in the 1536x1024 hero render.
P00 = np.array([83.0, 544.0]); P10 = np.array([644.0, 434.0])
P11 = np.array([795.0, 715.0]); P01 = np.array([212.0, 830.0])
u0, u1 = 0.5 - 132 / 240 / 2, 0.5 + 132 / 240 / 2
v0, v1 = 0.472 - 44 / 170 / 2, 0.472 + 44 / 170 / 2
def bil(u, v):
    return (1 - v) * ((1 - u) * P00 + u * P10) + v * ((1 - u) * P01 + u * P11)
dst = np.array([bil(u0, v0), bil(u1, v0), bil(u1, v1), bil(u0, v1)], dtype=np.float64)
src = np.array([[0, 0], [900, 0], [900, 300], [0, 300]], dtype=np.float64)
def homography(sp, dp):
    A, b = [], []
    for (x, y), (X, Y) in zip(sp, dp):
        A.append([x, y, 1, 0, 0, 0, -X * x, -X * y]); b.append(X)
        A.append([0, 0, 0, x, y, 1, -Y * x, -Y * y]); b.append(Y)
    return np.append(np.linalg.solve(np.array(A), np.array(b)), 1.0).reshape(3, 3)
Hinv = np.linalg.inv(homography(src, dst)); Hinv /= Hinv[2, 2]
foil = gold.transform(base.size, Image.Transform.PERSPECTIVE, Hinv.flatten()[:8].tolist(), resample=Image.Resampling.BICUBIC)
alpha = foil.getchannel('A')
shade = Image.new('RGBA', base.size, (20, 14, 10, 0))
shade.putalpha(alpha.filter(ImageFilter.GaussianBlur(1.2)).point(lambda p: int(p * .22)))
sh_arr = np.array(shade); sh_arr[:, :, 3] = np.roll(sh_arr[:, :, 3], (1, 1), axis=(0, 1))
out = Image.alpha_composite(base, Image.fromarray(sh_arr, 'RGBA'))
out = Image.alpha_composite(out, foil)

# Round foil seal: gold disc, charcoal emblem, subtle contact shadow.
emblem = gold.crop((20, 0, 290, 300)).resize((270, 300), Image.Resampling.LANCZOS)
S = 4; R = 60; r = R * S
sticker = Image.new('RGBA', (2 * r, 2 * r), (0, 0, 0, 0)); d = ImageDraw.Draw(sticker)
d.ellipse((0, 0, 2 * r - 1, 2 * r - 1), fill=(204, 169, 108, 255))
d.ellipse((int(r * .10), int(r * .10), int(2 * r - r * .10), int(2 * r - r * .10)), outline=(45, 35, 26, 255), width=3 * S)
ea = emblem.getchannel('A').resize((int(r * 1.20), int(r * 1.33)), Image.Resampling.LANCZOS)
emb = Image.new('RGBA', ea.size, (37, 30, 24, 0)); emb.putalpha(ea)
sticker.alpha_composite(emb, ((2 * r - ea.width) // 2, (2 * r - ea.height) // 2 + 4 * S))
sticker = sticker.resize((64, 64), Image.Resampling.LANCZOS).rotate(9, resample=Image.Resampling.BICUBIC, expand=True)
sticker = sticker.resize((76, 48), Image.Resampling.LANCZOS)
shadow = Image.new('RGBA', (120, 110), (0, 0, 0, 0)); sd = ImageDraw.Draw(shadow)
sd.ellipse((25, 36, 101, 88), fill=(0, 0, 0, 62)); shadow = shadow.filter(ImageFilter.GaussianBlur(7))
sx, sy = 512, 864
out.alpha_composite(shadow, (sx - 58, sy - 54))
out.alpha_composite(sticker, (sx - sticker.width // 2, sy - sticker.height // 2))

out.convert('RGB').save('brand/packaging/kailashorigin-packaging-hero.png', optimize=True)
print('hero rebuilt', out.size)
