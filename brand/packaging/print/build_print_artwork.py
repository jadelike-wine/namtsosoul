from PIL import Image, ImageFilter, ImageCms, PngImagePlugin
import numpy as np

# ── Inputs ────────────────────────────────────────────────────────────────
SRC_LOGO = 'brand/packaging/reference/kailashorigin-logo.png'   # original 900×300 brand artwork
OUT = 'brand/packaging/print'

# ── Production palette (flat, single spot colour, not a gradient) ─────────
CHARCOAL = (35, 30, 25)     # #231E19 炭岩褐 / dyed charcoal paper
GOLD = (198, 160, 100)      # #C6A064 古金 / matte gold foil proof colour
DPI = 300
MM = DPI / 25.4

def px(mm):
    return int(round(mm * MM))

LID_W, LID_H = 220.0, 150.0               # trim size of the lid face
BLEED = 3.0                               # bleed on each side
ART_W, ART_H = LID_W + 2 * BLEED, LID_H + 2 * BLEED  # 226 × 156 mm
LOGO_W, LOGO_H = 120.0, 40.0              # placed size; 3:1

# sRGB profile embedded so colour-managed workflows open predictably.
srgb = ImageCms.ImageCmsProfile(ImageCms.createProfile('sRGB')).tobytes()

logo_rgba = Image.open(SRC_LOGO).convert('RGBA')
# LANCZOS keeps the hand-drawn curves clean; a tiny unsharp lifts the 1.57× enlargement
# without changing the stroke weights.
def resized_alpha(target_w, target_h):
    a = logo_rgba.getchannel('A').resize((target_w, target_h), Image.Resampling.LANCZOS)
    a = a.filter(ImageFilter.UnsharpMask(radius=0.8, percent=55, threshold=1))
    return a

# ── 01  Full-colour lid artwork, with bleed (the image sent to the printer) ─
art_w, art_h = px(ART_W), px(ART_H)
lw, lh = px(LOGO_W), px(LOGO_H)
alpha = resized_alpha(lw, lh)
logo_layer = Image.new('RGBA', (lw, lh), GOLD + (0,))
logo_layer.putalpha(alpha)

art = Image.new('RGB', (art_w, art_h), CHARCOAL)
art_rgba = art.convert('RGBA')
# outer artwork is centred, which also centres the 220×150 trim
x = (art_w - lw) // 2
y = (art_h - lh) // 2
art_rgba.alpha_composite(logo_layer, (x, y))
art = art_rgba.convert('RGB')
meta = PngImagePlugin.PngInfo()
meta.add_text('Title', 'kailashorigin - lid print artwork')
meta.add_text('Description', 'Lid face 220x150mm trim, 3mm bleed each side; logo 120x40mm centred; charcoal #231E19; gold #C6A064. sRGB, 300dpi.')
meta.add_text('Software', 'kailashorigin packaging studio / 2026.12')
art.save(f'{OUT}/kailashorigin-lid-print-artwork_226x156mm_3mm-bleed_300dpi.png',
         dpi=(300, 300), icc_profile=srgb, pnginfo=meta, optimize=True)
# A .jpg copy for portals / chat that only accept JPG.
art.save(f'{OUT}/kailashorigin-lid-print-artwork_226x156mm_3mm-bleed_300dpi.jpg',
         dpi=(300, 300), quality=97, subsampling=0, optimize=True)

# ── 02  Foil plate: K black only, full lid 220×150 trim, 1:1 ──────────────
plate_w, plate_h = px(LID_W), px(LID_H)
mask = resized_alpha(lw, lh)
# preserve thin calligraphic lines: threshold just below 50% so tiny strokes stay open
mask = mask.point(lambda a: 255 if a >= 110 else 0)
plate = Image.new('L', (plate_w, plate_h), 255)
plate.paste(Image.new('L', (lw, lh), 0), ((plate_w - lw) // 2, (plate_h - lh) // 2), mask)
plate.convert('RGB').save(f'{OUT}/kailashorigin-lid-foil-plate_220x150mm_300dpi.png',
                          dpi=(300, 300), optimize=True)
# also a pure bitmap (1-bit) version for RIP / engraving
plate.point(lambda a: 0 if a < 128 else 255, mode='1').save(
    f'{OUT}/kailashorigin-lid-foil-plate_220x150mm_300dpi_1bit.png', optimize=True)
plate.convert('RGB').save(f'{OUT}/kailashorigin-lid-foil-plate_220x150mm_300dpi.jpg',
                          dpi=(300, 300), quality=97, subsampling=0, optimize=True)

print('artwork:', (art_w, art_h), 'logo', (lw, lh), 'at', (x, y), 'mm', round(x/MM, 2), round(y/MM, 2))
print('plate  :', (plate_w, plate_h), 'logo at', ((plate_w - lw) // 2, (plate_h - lh) // 2))
