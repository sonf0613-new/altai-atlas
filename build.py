from argparse import ArgumentParser
from base64 import b64encode
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
from tempfile import NamedTemporaryFile


def validate_data(data):
    figures = data['figures']
    keys = {row['key'] for row in figures}
    if len(keys) != len(figures) or set(data['enrichment']) - keys:
        raise ValueError('Повтор ключа участка или сведения без привязки к участку.')
    for row in figures:
        if set(row.get('contourPeers', [])) - keys:
            raise ValueError(f"Не найден соседний участок для {row['key']}")
        for item in row.get('earlyNumbers', []):
            if item['source'] not in data['earlyNumberSources']:
                raise ValueError(f"Не найден источник номера для {row['key']}")
        for sheet in row.get('sourceSheets', [row['sheet']]):
            if sheet not in data['sheetNames'] or sheet not in data['urls']['sheets']:
                raise ValueError(f"Не найден лист {sheet} для {row['key']}")

    parishes = data['parishes']
    entries = parishes['entries']
    parish_index = {row['id']: row for row in entries}
    if len(parish_index) != len(entries):
        raise ValueError('Повтор идентификатора прихода.')
    sites = {}
    for row in entries:
        cases = row['cases']
        if len({(c['archive'], c['ref'], c['url']) for c in cases}) != len(cases):
            raise ValueError(f"Дело повторяется в одной карточке: {row['id']}")
        if any(c.get('placeOnly') and not c.get('note') for c in cases):
            raise ValueError(f"Нет пояснения к делу по селению: {row['id']}")
        if not row.get('coordinates'):
            continue
        point = tuple(row['coordinates'])
        names = {row['place'], *row['names']}
        if point in sites and not sites[point].intersection(names):
            raise ValueError(f"Разные селения привязаны к одной точке: {point}")
        sites.setdefault(point, set()).update(names)
    linked_members = set()
    for plot in figures:
        names = set()
        for place in plot.get('settlements', []):
            if (not place.get('names') or not place.get('sources') or
                    any(not source.get('label', '').strip() for source in place['sources'])):
                raise ValueError(f"Проверьте название и источники селения на участке {plot['key']}")
            for name in place['names']:
                form = name.strip().casefold().replace('ё', 'е')
                if not form or form in names:
                    raise ValueError(f"Пустое или повторное название селения на участке {plot['key']}: {name}")
                names.add(form)
            if type(place.get('provisional', False)) is not bool or (place.get('provisional') and not place.get('note')):
                raise ValueError(f"Проверьте пояснение к предположительной привязке на участке {plot['key']}")
            if 'coordinates' in place:
                lon, lat = place['coordinates']
                if not (-180 <= lon <= 180 and -90 < lat < 90):
                    raise ValueError(f"Проверьте координаты селения {place['names'][0]}")
            if 'parish1914' in place or 'member1914' in place:
                directory = parish_index.get(place.get('parish1914'), {}).get('directory', {})
                if place.get('member1914') not in directory.get('members', []):
                    raise ValueError(f"Проверьте приход селения {place['names'][0]} за 1914 г.")
                member = (place['parish1914'], place['member1914'])
                if member in linked_members:
                    raise ValueError(f"Две привязки одного селения в приходе за 1914 г.: {member}")
                linked_members.add(member)
    cases = [case for row in entries for case in row['cases']]
    unresolved = parishes['unresolved']
    matched = {case['url'] for case in cases if case['url'].startswith('https://altarchives.ru/case/')}
    unlinked = {case['url'] for case in unresolved}
    if matched & unlinked or len(unlinked) != len(unresolved):
        raise ValueError('В списке дел без привязки есть повторы или уже привязанные дела.')
    if any('scan' in case and type(case['scan']) is not bool for case in cases + unresolved):
        raise ValueError('Признак оцифровки должен быть логическим значением.')
    counts = dict(parishes=len(entries), pins=len(sites), unmapped=sum(not row.get('coordinates') for row in entries),
                  rows=len(matched) + len(unlinked), matched=len(matched), unresolved=len(unlinked),
                  additional=sum(case['url'] not in matched for case in cases),
                  indexed1914=sum(bool(row.get('directory')) for row in entries),
                  withOtherSources=sum(bool(row['sources']) for row in entries))
    for field, value in counts.items():
        if parishes['coverage'][field] != value:
            raise ValueError(f'Проверьте coverage.{field} в parishes.json. Получено {value}.')


def versioned_url(path, content):
    return f"src/{path}?v={sha256(content).hexdigest()[:12]}"


def image_url(content):
    return 'data:image/webp;base64,' + b64encode(content).decode('ascii')


def read_webp(path):
    content = path.read_bytes()
    if content[:4] != b'RIFF' or content[8:12] != b'WEBP':
        raise ValueError(f'Повреждён заголовок WebP у {path}')
    return content


def preview_level(source, path, width, regenerate, *, embed=False, suffix=''):
    preview = path.parent / 'preview' / (path.stem + suffix + '.webp')
    if regenerate:
        preview.parent.mkdir(exist_ok=True)
        subprocess.run(['cwebp', '-quiet', '-m', '5', '-q', '72', '-resize', str(width), '0',
                        str(path), '-o', str(preview)], check=True)
    content = read_webp(preview)
    url = image_url(content) if embed else versioned_url(preview.relative_to(source).as_posix(), content)
    return dict(width=width, url=url)


def prepare_images(source, tiles, regenerate):
    online, offline = [], []
    for tile in tiles:
        path = (source / tile['url']).resolve()
        if path.parent != source / 'tiles' or path.suffix != '.webp':
            raise ValueError(f"Ожидается файл WebP из src/tiles, получен {tile['url']}")
        image = read_webp(path)
        offline.append(dict(tile, url=image_url(image)))

        outer = path.name.startswith('outer-')
        if outer:
            width = 320 if path.name == 'outer-5_1.webp' else 512
            levels = [preview_level(source, path, width, regenerate)]
        else:
            # Весь край помещается в четырёх встроенных фрагментах. Остальные масштабы нужны при зуме.
            levels = [preview_level(source, path, 768, regenerate, embed=True),
                      preview_level(source, path, 1536, regenerate, suffix='-medium')]
        levels.append(dict(url=versioned_url(tile['url'], image)))
        online.append(dict(bounds=tile['bounds'], levels=levels, outer=outer))
    return online, offline


def render(source, data):
    sections = {
        'ATLAS_CSS': (source / 'atlas.css').read_text(encoding='utf-8'),
        'ATLAS_DATA': json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(',', ':')).replace('<', r'\u003c'),
        'ATLAS_JS': (source / 'atlas.js').read_text(encoding='utf-8'),
    }
    template = (source / 'index.template.html').read_text(encoding='utf-8')
    template = re.sub(r'^<meta [^\n]* data-template-only>\n', '', template, flags=re.MULTILINE)
    markers = r'/\* \{\{(ATLAS_CSS|ATLAS_DATA|ATLAS_JS)\}\} \*/'
    if sorted(re.findall(markers, template)) != sorted(sections):
        raise ValueError('В шаблоне нужен один маркер для каждого встраиваемого раздела.')
    return re.sub(markers, lambda match: sections[match[1]], template).encode('utf-8')


def write_page(output, page):
    with NamedTemporaryFile(dir=output.parent, delete=False) as stream:
        temporary = Path(stream.name)
        try:
            stream.write(page)
            stream.close()
            temporary.chmod(0o644)
            temporary.replace(output)
        finally:
            temporary.unlink(missing_ok=True)
    print(output)


def main():
    parser = ArgumentParser(description='Сборка веб-версии и автономной карты Алтая')
    options = parser.add_mutually_exclusive_group()
    options.add_argument('--check', action='store_true', help='проверить данные и обе страницы без записи')
    options.add_argument('--previews', action='store_true', help='обновить обзорные фрагменты с помощью cwebp')
    args = parser.parse_args()
    project = Path(__file__).resolve().parent
    source = project / 'src'
    data = json.loads((source / 'atlas-data.json').read_bytes())
    raw_parishes = (source / 'parishes.json').read_bytes()
    parishes = data['parishes'] = json.loads(raw_parishes)
    validate_data(data)
    online, offline = prepare_images(source, data['images'], args.previews)
    # Для поиска нужны названия, координаты и состав приходов. Дела читаем при открытии карточки.
    entries = [dict({k: v for k, v in row.items() if k != 'cases'}, caseCount=len(row['cases']))
               for row in parishes['entries']]
    index = dict(parishes, entries=entries, url=versioned_url('parishes.json', raw_parishes))
    pages = {
        'offline.html': render(source, dict(data, images=offline)),
        'index.html': render(source, dict(data, images=online, parishes=index)),
    }
    for name, page in pages.items():
        output = project / name
        if args.check:
            if not output.is_file() or output.read_bytes() != page:
                raise SystemExit(f'{name} отсутствует или устарел. Запустите python3 build.py')
        else:
            write_page(output, page)
    if args.check:
        print('Данные проверены, index.html и offline.html соответствуют исходникам.')


if __name__ == '__main__':
    main()
