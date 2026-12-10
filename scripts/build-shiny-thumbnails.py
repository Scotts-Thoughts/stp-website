"""
Builds public/images/pokemon_thumbnail_shiny/: the official shiny artwork of every thumbnail in
public/images/pokemon_thumbnail/, under the same file name. Shiny runs ("Blastoise-shiny") show
these (src/utils/pokemon/shiny/shinyArt.ts); a picture with none here is recoloured instead.

The thumbnails are the official artwork, and PokeAPI's sprites repository has the official
artwork and the official shiny artwork for every Pokemon. For each thumbnail this script finds
the matching PokeAPI Pokemon, checks that PokeAPI's normal artwork is the same drawing as the
thumbnail, and checks that the shiny artwork is the same drawing as PokeAPI's normal one
(for many newer Pokemon and forms it's a different render). Only then does it write the shiny,
framed exactly like the thumbnail, at most 256 px tall.

Usage (Python 3 with Pillow and NumPy; downloads about 2,800 PNGs from raw.githubusercontent.com
the first time, cached in --cache):

    python scripts/build-shiny-thumbnails.py [--cache <folder>]

It prints what it couldn't match. Re-run it after adding thumbnails.
"""
import argparse, csv, io, os, re, sys, urllib.request
import concurrent.futures as cf
from collections import Counter

import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
IMAGES = os.path.join(ROOT, 'public', 'images')
OUT = os.path.join(IMAGES, 'pokemon_thumbnail_shiny')
RAW = 'https://raw.githubusercontent.com/PokeAPI'
ARTWORK = RAW + '/sprites/master/sprites/pokemon/other/official-artwork/'
MAX_HEIGHT = 256
REGIONS = {'alolan': 'alola', 'galarian': 'galar', 'hisuian': 'hisui', 'paldean': 'paldea'}


def key(name):
    return re.sub(r'[^a-z0-9]', '', name.lower())


def download(url, path):
    if not os.path.exists(path):
        try:
            with urllib.request.urlopen(url, timeout=60) as r:
                data = r.read()
        except Exception:
            return None
        with open(path, 'wb') as f:
            f.write(data)
    return path


def load_ids(cache):
    """PokeAPI identifier (letters and digits only) -> Pokemon id, plus species -> default id."""
    ids = {}
    for table in ('pokemon_species', 'pokemon'):
        path = download(f'{RAW}/pokeapi/master/data/v2/csv/{table}.csv', os.path.join(cache, f'{table}.csv'))
        if not path:
            sys.exit(f"couldn't download PokeAPI's {table}.csv")
        for row in csv.DictReader(open(path, encoding='utf-8')):
            ids[key(row['identifier'])] = int(row['id'])  # a Pokemon's own identifier wins over its species'
    return ids


def candidates(filename, ids):
    """PokeAPI ids a thumbnail's file name may stand for, most likely first."""
    n = filename.lower().lstrip('-').replace('♀', 'f').replace('♂', 'm')
    names = [n]
    words = re.split(r'[- ]', n)
    if words[0] in REGIONS and len(words) > 1:  # "Alolan-Vulpix" -> "vulpix-alola"
        names.append('-'.join([words[1], REGIONS[words[0]]] + words[2:]))
    mega = re.match(r"^mega ([a-z0-9.' ]+?)(?: ([xyz]))?$", n)  # "Mega Charizard X" -> "charizard-mega-x"
    if mega:
        names.append(mega.group(1) + '-mega' + ('-' + mega.group(2) if mega.group(2) else ''))
    return [ids[key(x)] for x in names if key(x) in ids]


def bbox(im):
    return im.getchannel('A').point(lambda v: 255 if v > 24 else 0).getbbox()


def same_drawing(a, b):
    """True when two pictures are the same drawing (colours may differ a little between renders)."""
    a, b = a.crop(bbox(a)), b.crop(bbox(b))
    ra, rb = a.width / a.height, b.width / b.height
    if abs(ra - rb) > 0.06 * max(1, ra):
        return False
    A = np.asarray(a.resize(b.size)).astype(float)
    B = np.asarray(b).astype(float)
    ma, mb = A[..., 3] > 128, B[..., 3] > 128
    both = ma & mb
    overlap = both.sum() / max(1, (ma | mb).sum())
    diff = np.abs(A[..., :3] - B[..., :3])[both].mean() if both.any() else 999
    return (diff < 20 and overlap > 0.95) or (diff < 32 and overlap > 0.975)


def artwork(cache, pid, shiny):
    path = download(ARTWORK + ('shiny/' if shiny else '') + f'{pid}.png',
                    os.path.join(cache, f'{pid}{"s" if shiny else ""}.png'))
    try:
        return Image.open(path).convert('RGBA') if path else None
    except Exception:
        return None


def build(filename, ids, cache):
    thumb = Image.open(os.path.join(IMAGES, 'pokemon_thumbnail', filename + '.webp')).convert('RGBA')
    full_path = os.path.join(IMAGES, 'pokemon', filename + '.webp')
    reference = Image.open(full_path).convert('RGBA') if os.path.exists(full_path) else thumb
    ids_tried = candidates(filename, ids)
    if not ids_tried:
        return 'no PokeAPI match'
    for pid in ids_tried:
        normal = artwork(cache, pid, False)
        if normal is None or not same_drawing(reference, normal):
            continue
        shiny = artwork(cache, pid, True)
        if shiny is None:
            return 'no shiny artwork'
        # The shiny, cropped like PokeAPI's normal picture and placed where the thumbnail's drawing is.
        tb, nb = bbox(thumb), bbox(normal)
        piece = shiny.crop(nb).resize((tb[2] - tb[0], tb[3] - tb[1]), Image.LANCZOS)
        out = Image.new('RGBA', thumb.size, (0, 0, 0, 0))
        out.paste(piece, (tb[0], tb[1]))
        A = np.asarray(thumb)[..., 3] > 128
        B = np.asarray(out)[..., 3] > 128
        if (A & B).sum() / max(1, (A | B).sum()) < 0.9:
            return 'shiny artwork is a different drawing'
        if out.height > MAX_HEIGHT:  # same aspect ratio, so the same box on screen
            out = out.resize((max(1, round(out.width * MAX_HEIGHT / out.height)), MAX_HEIGHT), Image.LANCZOS)
        out.save(os.path.join(OUT, filename + '.webp'), 'WEBP', quality=90, method=6)
        return 'ok'
    return 'thumbnail is a different drawing'


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--cache', default=os.path.join(ROOT, 'scripts', '.shiny-cache'))
    args = parser.parse_args()
    os.makedirs(args.cache, exist_ok=True)
    os.makedirs(OUT, exist_ok=True)
    ids = load_ids(args.cache)
    files = sorted(f[:-5] for f in os.listdir(os.path.join(IMAGES, 'pokemon_thumbnail')) if f.endswith('.webp'))
    with cf.ThreadPoolExecutor(16) as pool:
        results = dict(zip(files, pool.map(lambda f: build(f, ids, args.cache), files)))
    print(Counter(results.values()))
    for f, r in results.items():
        if r != 'ok':
            print(f'  {f}: {r}')


if __name__ == '__main__':
    main()
