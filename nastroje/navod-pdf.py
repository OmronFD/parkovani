# Vygeneruje jednostránkový obrázkový návod k instalaci aplikace na iPhone a Android.
# Potřebuje reportlab (pip install reportlab) a písmo Segoe UI z Windows (kvůli češtině).
#   python nastroje/navod-pdf.py
# Výstup: navod/Parkovani-instalace.pdf
import os
from reportlab.pdfgen import canvas
from reportlab.lib.colors import HexColor, white, black
from reportlab.lib.utils import simpleSplit
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.graphics.barcode import qr
from reportlab.graphics.shapes import Drawing
from reportlab.graphics import renderPDF

URL = 'https://omronfd.github.io/parkovani/'
URL_KRATKA = 'omronfd.github.io/parkovani'
VYSTUP = os.path.join(os.path.dirname(__file__), '..', 'navod', 'Parkovani-instalace.pdf')

pdfmetrics.registerFont(TTFont('S', 'C:/Windows/Fonts/segoeui.ttf'))
pdfmetrics.registerFont(TTFont('SB', 'C:/Windows/Fonts/segoeuib.ttf'))

MODRA = HexColor('#0b57a4')
SVETLE = HexColor('#eef1f5')
RAMECEK = HexColor('#c3ccd8')
SEDA = HexColor('#9aa6b5')
TMAVA = HexColor('#1b2430')
ZVYRAZ = HexColor('#e3530d')     # oranžová: „sem klepněte“
ZVYRAZ_BG = HexColor('#fff1c9')

W, H = 595, 842
M = 30


def text(c, x, y, s, font='S', size=8, color=TMAVA, align='l'):
    c.setFont(font, size); c.setFillColor(color)
    {'l': c.drawString, 'c': c.drawCentredString, 'r': c.drawRightString}[align](x, y, s)


def kruh_zvyrazneni(c, x, y, r):
    """Oranžový kruh kolem prvku, na který se klepne."""
    c.setStrokeColor(ZVYRAZ); c.setLineWidth(1.8); c.setFillColor(HexColor('#ff8a4d'), 0.0)
    c.circle(x, y, r, stroke=1, fill=0)


def obdelnik_zvyrazneni(c, x, y, w, h, r=3):
    c.setStrokeColor(ZVYRAZ); c.setLineWidth(1.8)
    c.roundRect(x, y, w, h, r, stroke=1, fill=0)


def ikona_p(c, x, y, s, kulata=False):
    """Ikona aplikace: bílé P na modrém pozadí."""
    c.setFillColor(MODRA)
    c.roundRect(x, y, s, s, s * (0.5 if kulata else 0.22), stroke=0, fill=1)
    text(c, x + s / 2, y + s * 0.24, 'P', 'SB', s * 0.62, white, 'c')


def obrazovka(c, x, y, w, h):
    c.setFillColor(white); c.setStrokeColor(RAMECEK); c.setLineWidth(1)
    c.roundRect(x, y, w, h, 9, stroke=1, fill=1)


def sdilet(c, cx, cy, s=7, barva=MODRA):
    """Ikona Sdílet: otevřený čtverec se šipkou nahoru."""
    c.setStrokeColor(barva); c.setLineWidth(1.3); c.setLineCap(1)
    c.line(cx - s, cy - s * 0.1, cx - s, cy - s); c.line(cx - s, cy - s, cx + s, cy - s)
    c.line(cx + s, cy - s, cx + s, cy - s * 0.1)
    c.line(cx, cy - s * 0.35, cx, cy + s * 1.15)
    c.line(cx, cy + s * 1.15, cx - s * 0.45, cy + s * 0.7); c.line(cx, cy + s * 1.15, cx + s * 0.45, cy + s * 0.7)


def tri_tecky(c, cx, cy, barva=TMAVA, r=1.5, mezera=5):
    c.setFillColor(barva)
    for d in (-mezera, 0, mezera):
        c.circle(cx, cy + d, r, stroke=0, fill=1)


# ---------- iPhone ----------
def ip1(c, x, y, w, h):
    obrazovka(c, x, y, w, h)
    ikona_p(c, x + w / 2 - 14, y + h * 0.55, 28)
    text(c, x + w / 2, y + h * 0.42, 'Parkování', 'SB', 8, TMAVA, 'c')
    c.setFillColor(SVETLE); c.roundRect(x + 8, y + 10, w - 16, 20, 9, stroke=0, fill=1)
    text(c, x + w / 2, y + 17, URL_KRATKA, 'S', 6.2, TMAVA, 'c')
    obdelnik_zvyrazneni(c, x + 5, y + 7, w - 10, 26, 10)
    text(c, x + w / 2, y + h - 12, 'Safari', 'SB', 7, MODRA, 'c')


def ip2(c, x, y, w, h):
    obrazovka(c, x, y, w, h)
    ikona_p(c, x + w / 2 - 14, y + h * 0.5, 28)
    c.setFillColor(SVETLE); c.rect(x + 1, y + 1, w - 2, 30, stroke=0, fill=1)
    ys = y + 15
    xs = [x + w * k for k in (0.12, 0.31, 0.5, 0.69, 0.88)]
    c.setStrokeColor(MODRA); c.setLineWidth(1.3)
    c.line(xs[0] + 3, ys + 5, xs[0] - 2, ys); c.line(xs[0] - 2, ys, xs[0] + 3, ys - 5)          # zpět
    c.line(xs[1] - 3, ys + 5, xs[1] + 2, ys); c.line(xs[1] + 2, ys, xs[1] - 3, ys - 5)          # vpřed
    sdilet(c, xs[2], ys, 6)
    c.rect(xs[3] - 6, ys - 5, 12, 10, stroke=1, fill=0)                                        # záložky
    c.rect(xs[4] - 5, ys - 6, 9, 9, stroke=1, fill=0); c.rect(xs[4] - 2, ys - 3, 9, 9, stroke=1, fill=0)
    kruh_zvyrazneni(c, xs[2], ys, 12)


def ip3(c, x, y, w, h):
    obrazovka(c, x, y, w, h)
    c.setFillColor(SVETLE); c.roundRect(x + 4, y + 4, w - 8, h * 0.78, 7, stroke=0, fill=1)
    ikona_p(c, x + 10, y + h * 0.78 - 16, 15)
    text(c, x + 30, y + h * 0.78 - 8, 'Parkování', 'SB', 7)
    radky = ['Kopírovat', 'Přidat do záložek', 'Přidat na plochu', 'Tisk']
    ry = y + h * 0.78 - 36
    for i, r in enumerate(radky):
        yy = ry - i * 22
        zv = r == 'Přidat na plochu'
        c.setFillColor(ZVYRAZ_BG if zv else white); c.roundRect(x + 9, yy - 6, w - 18, 18, 4, stroke=0, fill=1)
        text(c, x + 14, yy, r, 'SB' if zv else 'S', 6.8)
        if zv:
            c.setStrokeColor(TMAVA); c.setLineWidth(1); c.rect(x + w - 24, yy - 3, 10, 10, stroke=1, fill=0)
            c.line(x + w - 19, yy - 1, x + w - 19, yy + 5); c.line(x + w - 22, yy + 2, x + w - 16, yy + 2)
            obdelnik_zvyrazneni(c, x + 9, yy - 6, w - 18, 18, 4)


def domovska(c, x, y, w, h, kulata=False):
    obrazovka(c, x, y, w, h)
    s = 18; mez = (w - 3 * s) / 4
    for r in range(4):
        for k in range(3):
            if r == 3 and k == 1:
                continue
            ix = x + mez + k * (s + mez); iy = y + h - 22 - r * (s + 14)
            c.setFillColor(HexColor('#cfd6df'))
            c.roundRect(ix, iy, s, s, s * (0.5 if kulata else 0.25), stroke=0, fill=1)
    ix = x + mez + 1 * (s + mez); iy = y + h - 22 - 3 * (s + 14)
    ikona_p(c, ix, iy, s, kulata)
    text(c, ix + s / 2, iy - 12, 'Parkování', 'SB', 5.6, TMAVA, 'c')
    kruh_zvyrazneni(c, ix + s / 2, iy + s / 2, 14)


# ---------- Android ----------
def an1(c, x, y, w, h):
    obrazovka(c, x, y, w, h)
    ikona_p(c, x + w / 2 - 14, y + h * 0.45, 28)
    c.setFillColor(SVETLE); c.rect(x + 1, y + h - 33, w - 2, 32, stroke=0, fill=1)
    c.setFillColor(white); c.roundRect(x + 6, y + h - 27, w - 34, 20, 9, stroke=0, fill=1)
    text(c, x + 12, y + h - 20, URL_KRATKA, 'S', 5.6)
    tri_tecky(c, x + w - 12, y + h - 17, TMAVA)
    kruh_zvyrazneni(c, x + w - 12, y + h - 17, 10)
    text(c, x + w / 2, y + 9, 'Chrome', 'SB', 7, MODRA, 'c')


def an2(c, x, y, w, h):
    obrazovka(c, x, y, w, h)
    c.setFillColor(SVETLE); c.rect(x + 1, y + h - 33, w - 2, 32, stroke=0, fill=1)
    tri_tecky(c, x + w - 12, y + h - 17, TMAVA)
    mx, mw = x + 14, w - 22
    c.setFillColor(white); c.setStrokeColor(RAMECEK); c.setLineWidth(0.8)
    c.roundRect(mx, y + 12, mw, h - 56, 5, stroke=1, fill=1)
    radky = ['Nová karta', 'Anonymní karta', 'Nainstalovat aplikaci', 'Historie']
    for i, r in enumerate(radky):
        yy = y + h - 58 - i * 21
        zv = i == 2
        if zv:
            c.setFillColor(ZVYRAZ_BG); c.rect(mx + 1, yy - 7, mw - 2, 19, stroke=0, fill=1)
        text(c, mx + 6, yy, r, 'SB' if zv else 'S', 6.3 if zv else 6.5)
        if zv:
            obdelnik_zvyrazneni(c, mx + 1, yy - 7, mw - 2, 19, 2)


def an3(c, x, y, w, h):
    obrazovka(c, x, y, w, h)
    c.saveState(); c.setFillColor(black); c.setFillAlpha(0.18); c.roundRect(x + 1, y + 1, w - 2, h - 2, 8, stroke=0, fill=1); c.restoreState()
    dx, dw = x + 8, w - 16
    c.setFillColor(white); c.setStrokeColor(RAMECEK); c.roundRect(dx, y + h * 0.28, dw, h * 0.44, 8, stroke=1, fill=1)
    text(c, dx + 8, y + h * 0.28 + h * 0.44 - 14, 'Nainstalovat aplikaci?', 'SB', 6.8)
    ikona_p(c, dx + 8, y + h * 0.28 + 22, 20, True)
    text(c, dx + 34, y + h * 0.28 + 32, 'Parkování', 'S', 7)
    text(c, dx + dw - 62, y + h * 0.28 + 8, 'Zrušit', 'S', 6.5, MODRA, 'r')
    c.setFillColor(MODRA); c.roundRect(dx + dw - 56, y + h * 0.28 + 4, 46, 14, 7, stroke=0, fill=1)
    text(c, dx + dw - 33, y + h * 0.28 + 8, 'Instalovat', 'SB', 5.8, white, 'c')
    obdelnik_zvyrazneni(c, dx + dw - 59, y + h * 0.28 + 2, 52, 18, 8)


KARTY_IOS = [
    (ip1, 'Otevřete adresu v prohlížeči Safari (ne v Chromu).'),
    (ip2, 'Klepněte na Sdílet: čtverec se šipkou nahoru.'),
    (ip3, 'V nabídce zvolte Přidat na plochu a potvrďte.'),
    (lambda c, x, y, w, h: domovska(c, x, y, w, h, False), 'Hotovo. Aplikaci otevírejte z ikony na ploše.'),
]
KARTY_AND = [
    (an1, 'Otevřete adresu v Chromu a klepněte na tři tečky vpravo nahoře.'),
    (an2, 'Zvolte Nainstalovat aplikaci (nebo Přidat na plochu).'),
    (an3, 'Potvrďte tlačítkem Instalovat (Přidat).'),
    (lambda c, x, y, w, h: domovska(c, x, y, w, h, True), 'Hotovo. Aplikaci otevírejte z ikony na ploše.'),
]


def sekce(c, nadpis, podnadpis, karty, top):
    """Pruh s nadpisem a čtyři karty s kroky; top = horní okraj sekce (od spodku stránky)."""
    c.setFillColor(MODRA); c.roundRect(M, top - 24, W - 2 * M, 24, 6, stroke=0, fill=1)
    text(c, M + 10, top - 17, nadpis, 'SB', 12, white)
    text(c, W - M - 10, top - 17, podnadpis, 'S', 9, white, 'r')
    gap = 11.7; cw = (W - 2 * M - 3 * gap) / 4; ch = 222
    for i, (kreslit, popis) in enumerate(karty):
        bx = M + i * (cw + gap); by = top - 24 - 8 - ch
        c.setFillColor(SVETLE); c.setStrokeColor(RAMECEK); c.roundRect(bx, by, cw, ch, 8, stroke=1, fill=1)
        kreslit(c, bx + 7, by + 52, cw - 14, 162)
        c.setFillColor(ZVYRAZ); c.circle(bx + 13, by + 207, 9, stroke=0, fill=1)
        text(c, bx + 13, by + 203.5, str(i + 1), 'SB', 10, white, 'c')
        for j, radek in enumerate(simpleSplit(popis, 'S', 8.6, cw - 14)):
            text(c, bx + cw / 2, by + 38 - j * 11, radek, 'S', 8.6, TMAVA, 'c')
    return top - 24 - 8 - ch


def main():
    os.makedirs(os.path.dirname(VYSTUP), exist_ok=True)
    c = canvas.Canvas(VYSTUP, pagesize=(W, H))
    c.setTitle('Parkování: instalace na telefon'); c.setAuthor('Parkování Dock 3 / Dock 4')

    # záhlaví
    c.setFillColor(MODRA); c.rect(0, H - 78, W, 78, stroke=0, fill=1)
    ikona_p(c, M, H - 64, 44)
    text(c, M + 58, H - 38, 'Parkování Dock 3 / Dock 4', 'SB', 20, white)
    text(c, M + 58, H - 58, 'Instalace aplikace na telefon: 4 klepnutí, zdarma, bez obchodu s aplikacemi', 'S', 10, white)

    # adresa + QR
    q = qr.QrCodeWidget(URL, barLevel='M'); b = q.getBounds()
    velikost = 92
    d = Drawing(velikost, velikost, transform=[velikost / (b[2] - b[0]), 0, 0, velikost / (b[3] - b[1]), 0, 0])
    d.add(q)
    renderPDF.draw(d, c, M, H - 96 - velikost)
    text(c, M + velikost + 16, H - 116, 'Otevřete na telefonu tuto adresu', 'S', 10, TMAVA)
    text(c, M + velikost + 16, H - 140, URL_KRATKA, 'SB', 19, MODRA)
    text(c, M + velikost + 16, H - 160, 'nebo naskenujte QR kód fotoaparátem.', 'S', 10, TMAVA)
    text(c, M + velikost + 16, H - 180, 'Přihlaste se e-mailem a heslem a nechte telefon heslo uložit.', 'S', 9.5, TMAVA)
    text(c, M + velikost + 16, H - 193, 'Příště se přihlašovat nemusíte.', 'S', 9.5, TMAVA)

    spodek = sekce(c, 'iPhone', 'jen Safari', KARTY_IOS, H - 214)
    spodek = sekce(c, 'Android', 'Chrome', KARTY_AND, spodek - 20)

    # patička
    c.setStrokeColor(RAMECEK); c.setLineWidth(0.8); c.line(M, spodek - 16, W - M, spodek - 16)
    text(c, M, spodek - 32, 'Tip: aplikace funguje i bez internetu, ale rezervovat se bez připojení nedá (uvidíte upozornění).', 'S', 8.5, TMAVA)
    text(c, M, spodek - 45, 'Nejde Přidat na plochu na iPhonu? Odkaz musí být otevřený v Safari, ne uvnitř jiné aplikace (e-mail, Teams).', 'S', 8.5, TMAVA)
    c.showPage(); c.save()
    print('Uloženo:', os.path.abspath(VYSTUP))


if __name__ == '__main__':
    main()
