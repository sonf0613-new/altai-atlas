from argparse import ArgumentParser
from base64 import b64encode
import json
from pathlib import Path
import re
from tempfile import NamedTemporaryFile


def validate_data(data):
    figures = data['figures']
    keys = {row['key'] for row in figures}
    if len(keys) != len(figures) or set(data['enrichment']) - keys:
        raise ValueError('Повтор ключа участка или сведения без привязки к участку.')
    places = data['historicalPlaces']
    if len(keys.union(place['key'] for place in places)) != len(keys) + len(places):
        raise ValueError('Идентификаторы селений и участков должны быть уникальными.')
    for place in places:
        lon, lat = place['coordinates']
        if not (-180 <= lon <= 180 and -90 < lat < 90):
            raise ValueError(f"Проверьте координаты селения {place['title']}")
        if place.get('nearbyPlot') and place['nearbyPlot'] not in keys:
            raise ValueError(f"Не найден соседний участок для {place['title']}")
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
    for place in places:
        if place.get('parish1914'):
            directory = parish_index.get(place['parish1914'], {}).get('directory', {})
            if place['member1914'] not in directory.get('members', []):
                raise ValueError(f"Проверьте приход селения {place['title']} за 1914 г.")
    cases = [case for row in entries for case in row['cases']]
    unresolved = parishes['unresolved']
    matched = {case['url'] for case in cases if case['url'].startswith('https://altarchives.ru/case/')}
    unlinked = {case['url'] for case in unresolved}
    if matched & unlinked or len(unlinked) != len(unresolved):
        raise ValueError('В списке дел без привязки есть повторы или уже привязанные дела.')
    if any('scan' in case and type(case['scan']) is not bool for case in cases + unresolved):
        raise ValueError('Признак оцифровки должен быть логическим значением.')
    counts = dict(parishes=len(entries), pins=sum(bool(row.get('coordinates')) for row in entries),
                  rows=len(matched) + len(unlinked), matched=len(matched), unresolved=len(unlinked),
                  additional=sum(case['url'] not in matched for case in cases),
                  indexed1914=sum(bool(row.get('directory')) for row in entries),
                  withOtherSources=sum(bool(row['sources']) for row in entries))
    for field, value in counts.items():
        if parishes['coverage'][field] != value:
            raise ValueError(f'Проверьте coverage.{field} в parishes.json. Получено {value}.')


def main():
    parser = ArgumentParser(description='Сборка автономной карты Алтая')
    parser.add_argument('--check', action='store_true', help='проверить данные и актуальность HTML без записи')
    args = parser.parse_args()
    project = Path(__file__).resolve().parent
    source = project / 'src'
    output = project / 'index.html'
    data = json.loads((source / 'atlas-data.json').read_text(encoding='utf-8'))
    data['parishes'] = json.loads((source / 'parishes.json').read_text(encoding='utf-8'))
    validate_data(data)

    for tile in data['images']:
        path = (source / tile['url']).resolve()
        if path.parent != source / 'tiles' or path.suffix != '.webp':
            raise ValueError(f"Ожидается файл WebP из src/tiles, получен {tile['url']}")
        image = path.read_bytes()
        if image[:4] != b'RIFF' or image[8:12] != b'WEBP':
            raise ValueError(f'Повреждён заголовок WebP у {path.name}')
        tile['url'] = 'data:image/webp;base64,' + b64encode(image).decode('ascii')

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
    page = re.sub(markers, lambda match: sections[match[1]], template).encode('utf-8')
    if args.check:
        if not output.is_file() or output.read_bytes() != page:
            raise SystemExit('Карта не собрана или устарела. Запустите python3 build.py')
        print('Данные проверены, index.html соответствует исходникам.')
        return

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


if __name__ == '__main__':
    main()
