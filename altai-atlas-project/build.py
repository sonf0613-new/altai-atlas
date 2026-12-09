from base64 import b64encode
import json
from pathlib import Path
import re
from tempfile import NamedTemporaryFile


def main():
    project = Path(__file__).resolve().parent
    source = project / 'src'
    output = project / 'site' / 'index.html'
    data = json.loads((source / 'atlas-data.json').read_text(encoding='utf-8'))
    data['parishes'] = json.loads((source / 'parishes.json').read_text(encoding='utf-8'))

    for tile in data['images']:
        image = (source / tile['url']).read_bytes()
        tile['url'] = 'data:image/webp;base64,' + b64encode(image).decode('ascii')

    sections = {
        'ATLAS_CSS': (source / 'atlas.css').read_text(encoding='utf-8'),
        'ATLAS_DATA': json.dumps(data, ensure_ascii=False, separators=(',', ':')).replace('<', r'\u003c'),
        'ATLAS_JS': (source / 'atlas.js').read_text(encoding='utf-8'),
    }
    template = (source / 'index.template.html').read_text(encoding='utf-8')
    template = re.sub(r'^<meta [^\n]* data-template-only>\n', '', template, flags=re.MULTILINE)
    markers = r'/\* \{\{(ATLAS_CSS|ATLAS_DATA|ATLAS_JS)\}\} \*/'
    if sorted(re.findall(markers, template)) != sorted(sections):
        raise ValueError('В шаблоне нужен один маркер для каждого встраиваемого раздела.')
    page = re.sub(markers, lambda match: sections[match[1]], template)

    output.parent.mkdir(exist_ok=True)
    with NamedTemporaryFile(dir=output.parent, delete=False) as stream:
        temporary = Path(stream.name)
        try:
            stream.write(page.encode('utf-8'))
            stream.close()
            temporary.chmod(0o644)
            temporary.replace(output)
        finally:
            temporary.unlink(missing_ok=True)
    print(output)


if __name__ == '__main__':
    main()
