from PIL import Image, ImageFilter, ImageDraw
import numpy as np

SRC = 'brand/packaging/product-page/source/product-page-base.png'
LOGO = 'brand/packaging/reference/kailashorigin-logo.png'
OUT = 'brand/packaging/product-page'

base = Image.open(SRC).convert('RGBA')
logo = Image.open(LOGO).convert('RGBA')

# ── gold foil, lit from the upper-left like the photograph ─────────────────
w, h = logo.size
a = np.asarray(logo.getchannel('A'), dtype=np.float32) / 255.0
yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
xn, yn = xx / (w - 1), yy / (h - 1)
light = 0.55 + 0.29 * (1 - 0.58 * xn - 0.42 * yn) + 0.12 * np.exp(-((xn - .57) ** 2 + (yn - .25) ** 2) / .15)
rng = np.random.default_rng(19)
g = rng.normal(0, 1, (h, w)).astype(np.float32)
g = (np.asarray(Image.fromarray(np.uint8(np.clip(g * 20 + 128, 0, 255))).filter(ImageFilter.GaussianBlur(.8)), dtype=np.float32) - 128) / 128
light = np.clip(light + g * .03, 0, 1)
lo = np.array([157, 116, 64], dtype=np.float32)
hi = np.array([245, 216, 160], dtype=np.float32)
rgb = lo[None, None, :] + (hi - lo)[None, None, :] * light[..., None]
gold = Image.fromarray(np.dstack([np.clip(rgb, 0, 255), a * 255]).astype(np.uint8), 'RGBA')

# ── the closed lid's top panel, fitted to the photograph's edges ───────────
# quad corners clockwise from leftmost: left-top, back-top, right-front, front-left
P00 = np.array([38.85, 863.48])
P10 = np.array([528.72, 765.45])
P11 = np.array([697.10, 1110.11])
P01 = np.array([164.15, 1242.73])
# 120 x 40 mm logo on a 220 x 150 mm lid, exactly centred
u0, u1 = 0.5 - 120 / 220 / 2, 0.5 + 120 / 220 / 2
v0, v1 = 0.5 - 40 / 150 / 2, 0.5 + 40 / 150 / 2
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
shadow = Image.new('RGBA', base.size, (15, 10, 7, 0))
shadow.putalpha(alpha.filter(ImageFilter.GaussianBlur(1.5)).point(lambda p: int(p * .26)))
sh = np.array(shadow); sh[:, :, 3] = np.roll(sh[:, :, 3], (1, 1), axis=(0, 1))
out = Image.alpha_composite(base, Image.fromarray(sh, 'RGBA'))
out = Image.alpha_composite(out, foil)

out = out.convert('RGB')
out.save(f'{OUT}/kailashorigin-packaging-product-page_1086x1448.png', optimize=True)
out.resize((900, 1200), Image.Resampling.LANCZOS).save(f'{OUT}/kailashorigin-packaging-product-page_900x1200.png', optimize=True)
out.resize((900, 1200), Image.Resampling.LANCZOS).save(f'{OUT}/kailashorigin-packaging-product-page_900x1200.jpg', quality=94, subsampling=0, optimize=True)
# handy 900px-wide preview for viewing at chat scale
out.resize((750, 1000), Image.Resampling.LANCZOS).save('/tmp/product-page-preview.jpg', quality=92)
print('saved', out.size)
