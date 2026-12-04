#!/usr/bin/env python3
"""Original abstract cover art for the Sonos plugin's fixtures and listing screenshots.
No real album covers: each is a simple composition made here."""
import math, random, pathlib
out = pathlib.Path(__file__).resolve().parents[2] / 'tests' / 'sonos' / 'art'
out.mkdir(parents=True, exist_ok=True)
S = 600
def svg(body, bg): return f'<svg xmlns="http://www.w3.org/2000/svg" width="{S}" height="{S}" viewBox="0 0 {S} {S}"><rect width="{S}" height="{S}" fill="{bg}"/>{body}</svg>'
covers = {}
# 1 sun over water: warm orange disc, stripes
b = '<circle cx="300" cy="250" r="150" fill="#ff7a3d"/>' + ''.join(f'<rect x="0" y="{330+i*28}" width="600" height="{14-i}" fill="#1d1f3a" opacity="{.9-i*.07}"/>' for i in range(10))
covers['tide'] = svg('<rect width="600" height="330" fill="#f6c9a6"/>' + b, '#2c2f5a')
# 2 concentric rings, teal
covers['rings'] = svg(''.join(f'<circle cx="300" cy="300" r="{280-i*34}" fill="none" stroke="{c}" stroke-width="16"/>' for i, c in enumerate(['#0f5257','#16807a','#2bb3a3','#77d6c4','#c8f0e6','#f2fbf8','#77d6c4','#16807a'])), '#06292b')
# 3 grid of dots, magenta on cream
random.seed(3)
covers['dots'] = svg(''.join(f'<circle cx="{60+x*80}" cy="{60+y*80}" r="{random.choice([8,14,22,30])}" fill="{random.choice(["#d6246e","#2e1a47","#f29e4c"])}"/>' for x in range(7) for y in range(7)), '#f4ecdf')
# 4 diagonal bands, blue/violet
covers['bands'] = svg(''.join(f'<polygon points="{-600+i*120},600 {i*120},0 {i*120+60},0 {-540+i*120},600" fill="{c}"/>' for i, c in enumerate(['#3a2f8f','#5b4bd6','#8f7ff0','#c3b9ff','#5b4bd6','#3a2f8f','#211a5c','#8f7ff0','#c3b9ff','#5b4bd6','#3a2f8f','#211a5c'])), '#14103a')
# 5 big type-less shapes: green leaf
covers['leaf'] = svg('<path d="M120 480 C 120 220, 300 100, 500 110 C 490 320, 360 480, 120 480 Z" fill="#9bd46a"/><path d="M130 470 L 470 140" stroke="#244d1c" stroke-width="10"/>', '#183a1c')
# 6 halftone moon, mono
covers['moon'] = svg('<circle cx="300" cy="300" r="190" fill="#e9e4d8"/><circle cx="380" cy="250" r="170" fill="#111"/>' + ''.join(f'<circle cx="{40+x*44}" cy="560" r="3" fill="#e9e4d8"/>' for x in range(13)), '#111111')
# 7 red square, blue circle (bauhaus)
covers['bauhaus'] = svg('<rect x="70" y="70" width="280" height="280" fill="#d7372f"/><circle cx="380" cy="380" r="150" fill="#1f4fa8" opacity=".95"/><rect x="330" y="80" width="40" height="440" fill="#f2c230"/>', '#efe8da')
# 8 waveform, ochre
covers['wave'] = svg('<path d="' + 'M0 300 ' + ' '.join(f'L{x} {300+math.sin(x/38)*math.sin(x/170)*190:.1f}' for x in range(0, 601, 6)) + '" fill="none" stroke="#f0b429" stroke-width="12" stroke-linejoin="round"/>', '#3b2412')
# 9 gradient-free sunset blocks
covers['blocks'] = svg(''.join(f'<rect x="0" y="{i*75}" width="600" height="75" fill="{c}"/>' for i, c in enumerate(['#2b1055','#4a1773','#7b2a87','#b13c7f','#e05a6b','#f48c5b','#f8b84e','#fbe1a1'])), '#2b1055')
# 10 podcast: microphone glyph
covers['talk'] = svg('<rect x="240" y="120" width="120" height="220" rx="60" fill="#fef6e4"/><path d="M190 280 a110 110 0 0 0 220 0" fill="none" stroke="#fef6e4" stroke-width="18"/><rect x="291" y="390" width="18" height="70" fill="#fef6e4"/><rect x="230" y="455" width="140" height="18" rx="9" fill="#fef6e4"/>', '#0d7377')
for k, v in covers.items(): (out / f'{k}.svg').write_text(v)
print(len(covers), 'covers in', out)
