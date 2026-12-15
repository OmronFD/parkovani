# Jednostránkový manuál k aplikaci Parkování (pro uživatele).  python nastroje/manual-pdf.py
# Výstup: navod/Parkovani-manual.pdf   (potřebuje reportlab a písmo Segoe UI z Windows)
import os
from reportlab.pdfgen import canvas
from reportlab.lib.colors import HexColor, white
from reportlab.lib.utils import simpleSplit
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont

VYSTUP = os.path.join(os.path.dirname(__file__), '..', 'navod', 'Parkovani-manual.pdf')
pdfmetrics.registerFont(TTFont('S', 'C:/Windows/Fonts/segoeui.ttf'))
pdfmetrics.registerFont(TTFont('SB', 'C:/Windows/Fonts/segoeuib.ttf'))
MODRA = HexColor('#0b57a4'); TMAVA = HexColor('#1b2430'); SVETLE = HexColor('#eef1f5'); RAM = HexColor('#c3ccd8')
ORANZ = HexColor('#e3530d'); SEDA = HexColor('#5b6776')
W, H = 595, 842; M = 32


def t(c, x, y, s, f='S', z=9.5, col=TMAVA, al='l'):
    c.setFont(f, z); c.setFillColor(col)
    {'l': c.drawString, 'c': c.drawCentredString, 'r': c.drawRightString}[al](x, y, s)


def odstavec(c, x, y, s, w, z=10.5, f='S', col=TMAVA, lead=13.8):
    for r in simpleSplit(s, f, z, w):
        t(c, x, y, r, f, z, col); y -= lead
    return y


def nadpis(c, x, y, s, w):
    c.setFillColor(MODRA); c.roundRect(x, y - 4, w, 18, 5, stroke=0, fill=1)
    t(c, x + 8, y + 1, s, 'SB', 10.5, white)
    return y - 18


def sekce(c, x, y, w, titul, body):
    y = nadpis(c, x, y, titul, w)
    for b in body:
        c.setFillColor(ORANZ); c.circle(x + 6, y + 3, 1.8, stroke=0, fill=1)
        y = odstavec(c, x + 14, y, b, w - 16)
        y -= 2
    return y - 6


def barva(c, x, y, fill, ram, nazev, dash=False):
    c.setFillColor(HexColor(fill)); c.setStrokeColor(HexColor(ram)); c.setLineWidth(1.5)
    if dash: c.setDash(2, 2)
    c.roundRect(x, y - 3, 22, 13, 3, stroke=1, fill=1); c.setDash()
    t(c, x + 27, y, nazev, 'S', 9)


c = canvas.Canvas(VYSTUP, pagesize=(W, H))
c.setTitle('Parkování: jak to funguje'); c.setAuthor('Parkování Dock 3 / Dock 4')
c.setFillColor(MODRA); c.rect(0, H - 70, W, 70, stroke=0, fill=1)
c.setFillColor(white); c.roundRect(M, H - 56, 40, 40, 9, stroke=0, fill=1)
t(c, M + 20, H - 46, 'P', 'SB', 26, MODRA, 'c')
t(c, M + 54, H - 36, 'Parkování Dock 3 / Dock 4: jak to funguje', 'SB', 18, white)
t(c, M + 54, H - 55, 'Rezervace stání na 3 dny dopředu, na telefonu i v počítači: omronfd.github.io/parkovani', 'S', 9.5, white)

cw = (W - 2 * M - 16) / 2
xl, xr = M, M + cw + 16
yl = yr = H - 92

yl = sekce(c, xl, yl, cw, '1  Rezervace za 2 klepnutí', [
    'Přihlaste se e-mailem a heslem (telefon si je zapamatuje).',
    'Na obrazovce jsou 3 dny (dnes + další 2 pracovní dny) a 10 stání: Dock 3 hlavní budova 255–259, Dock 4 vedlejší budova 378–382.',
    'Klepněte na volné místo a pak na velké tlačítko Odeslat. Hotovo.',
    'Šipkami ‹ › listujete dny, Zpět na dnešek vrací na začátek. Záložka Týden ukazuje celý týden.',
    'Rezervace čeká na potvrzení administrátora. Až ji potvrdí, zezelená.',
])
yl = sekce(c, xl, yl, cw, '2  Co umí tlačítko Detaily', [
    'Celý den, nebo jen dopoledne či odpoledne.',
    'Pro zákazníka: zadáte jeho jméno, místo se zobrazí růžově. Zákazníků můžete zapsat kolik potřebujete.',
    'Pro sebe můžete mít jen jedno stání na den (druhé aplikace nepustí).',
])
yl = sekce(c, xl, yl, cw, '3  Změna a zrušení', [
    'Klepněte na svou rezervaci: Zrušit (uvolní místo ostatním) nebo Upravit (změna části dne, zákazníka).',
    'Upravená rezervace si ponechává stav (potvrzená zůstane potvrzená).',
])

yr = sekce(c, xr, yr, cw, '4  Barvy v přehledu', [])
yy = yr + 2
for i, (f, r, n, d) in enumerate([('#ffffff', '#9aa6b5', 'Volné', True), ('#0b57a4', '#0b57a4', 'Vybrané (před odesláním)', False),
                                  ('#dbe8f7', '#0b57a4', 'Moje rezervace', False), ('#fff1c9', '#c9a227', 'Čeká na potvrzení', False),
                                  ('#d9f0d9', '#2e8b3d', 'Potvrzené (jméno kolegy)', False), ('#fde1ec', '#c2185b', 'Zákazník (Z)', False),
                                  ('#ece6f7', '#6b4fa0', 'Vyhrazené stání manažerů', True)]):
    barva(c, xr + 6, yy - i * 18, f, r, n, d)
yr = yy - 6 * 18 - 20

yr = sekce(c, xr, yr, cw, '5  Stání 258 a 259', [
    'Jsou vyhrazená pro manažery (fialově). Zaměstnanec je zabrat nemůže, dokud je administrátor neodemkne pro daný den.',
])
yr = sekce(c, xr, yr, cw, '6  Dál než 3 dny: mimořádná žádost', [
    'Chcete místo na pozdější den (až 90 dní dopředu)? Vyberte volné místo a klepněte na ! Požádat o schválení.',
    'Povinně napište důvod (popisek). Žádost se administrátorovi zobrazí s vykřičníkem a on ji schválí nebo smaže.',
    'Najednou můžete mít nejvýše 3 otevřené mimořádné žádosti. Splněná nebo smazaná žádost místo uvolní.',
    'Dny, které nejsou pracovní (víkend, svátek), nejdou rezervovat.',
])
yr = sekce(c, xr, yr, cw, '7  Pro administrátory', [
    'Záložka Správa: žádosti čekající na schválení (Potvrdit / Smazat), mimořádné jsou označené „! MIMOŘÁDNÁ“.',
    'Administrátor zapisuje rezervace rovnou potvrzené, i za jiného uživatele nebo za jméno bez účtu (Detaily → Zapsat na zaměstnance).',
    'Stání 258 a 259 vidí administrátor volná (fialově) a může je vždy zabrat. Pro zaměstnance je odemkne v Detailech tlačítkem.',
])

y = min(yl, yr) - 4
c.setStrokeColor(RAM); c.setLineWidth(0.8); c.line(M, y, W - M, y)
y -= 15
y = odstavec(c, M, y, 'Tip: bez internetu uvidíte poslední načtený stav, ale rezervovat nelze. Zapomněli jste heslo? Na přihlašovací obrazovce klepněte na „Zapomněli jste heslo?“.', W - 2 * M, 9.5, 'S', SEDA, 12.5)
y = odstavec(c, M, y, 'Instalace na plochu telefonu: viz samostatný návod Parkovani-instalace.pdf. Problémy hlaste administrátorovi.', W - 2 * M, 9.5, 'S', SEDA, 12.5)
print('spodek', round(y))
c.showPage(); c.save()
