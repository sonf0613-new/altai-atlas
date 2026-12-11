"""Проверка веб-версии на локальном сервере и автономной карты в Chrome."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]


class LocalFiles(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def check_atlas(page, url, offline):
    requests = []
    page.on('request', lambda request: requests.append(urlsplit(request.url).path))
    page.goto(url)
    expect(page.locator('.atlas-map')).to_have_attribute('aria-busy', 'false')
    images = page.locator('.atlas-sheet image')
    expect(images).to_have_count(12)
    if offline:
        expect(page.locator('.atlas-download')).to_be_hidden()
        expect(page.locator('.atlas-sheet image[href^="data:"]')).to_have_count(12)
    else:
        expect(page.locator('.atlas-download')).to_be_visible()
        expect(page.locator('.atlas-sheet image[href]')).to_have_count(4)
        assert requests == ['/'], requests
    plots = page.locator('#altai-search')
    rows = page.locator('.atlas-list [data-pick]')
    card = page.locator('.atlas-detail')
    toggle = page.locator('#altai-parishes')
    churches = page.locator('#altai-parish-search')
    parishes = page.locator('#altai-parish-index .atlas-row')

    page.locator('[data-view="historical"]').click()
    if not offline:
        expect(page.locator('.atlas-sheet image[href^="src/tiles/preview/"]')).to_have_count(8)
    expect(page.locator('.atlas-pin[data-num]')).to_have_count(1063)
    expect(rows).to_have_count(1063)
    expect(page.locator('.atlas-place-pin, .place-key, [data-plot="place-adzhamovka"]')).to_have_count(0)
    plots.fill('№ 2 Демидовка')
    expect(rows).to_have_count(0)
    plots.fill('№ 2 Северный')
    expect(rows).to_contain_text(['№ 2 Северный'])
    plots.fill('№ 911')
    expect(rows).to_have_count(1)
    plots.fill('705 Западно-Жарковские')
    expect(rows).to_have_count(0)
    plots.fill('Демидовка№34')
    expect(rows).to_have_count(1)
    plots.press('Enter')
    expect(card).to_contain_text('Карта 1911 г. № 443 · Книга Соболева № 797')
    expect(card.locator('.atlas-early-numbers')).to_contain_text('№ 34')
    if not offline:
        expect(page.locator('.atlas-sheet image[href^="src/tiles/map-1911-1.webp"]')).to_have_count(1)
        assert requests.count('/src/tiles/map-1911-1.webp') == 1, requests
    plots.fill('V–2 797 Демидовка')
    expect(rows).to_have_count(1)
    plots.fill('Половинская группа')
    plots.press('Enter')
    card.get_by_role('button', name='Карточка № 362').click()
    expect(card.locator('h3')).to_have_text('Хутор № 31')
    expect(page.locator('.atlas-pin[data-plot="V2-362"]')).to_be_visible()
    expect(page.locator('.atlas-row[data-pick="V2-362"]')).to_have_attribute('aria-pressed', 'true')

    settlements = card.locator('dt').filter(has_text='Населённые пункты на участке').locator('+ dd')
    for query, key, name in [
        ('Глядень № 3', 'V2-766', 'Глядень № 4'),
        ('Гнаденталь', 'V2-840', 'Пятиугольный'),
        ('Ромны № 618', 'V2-618', 'Разрядный'),
        ('Новополтавка № 359', 'V2-359', 'Фионов Ракит'),
        ('Веселовка № 772', 'V2-772', 'Веселовский'),
        ('Гришаевка № 824', 'V2-824', 'Ананьевка'),
    ]:
        plots.fill(query)
        expect(rows).to_have_count(1)
        expect(rows.first).to_have_attribute('data-pick', key)
        plots.press('Enter')
        expect(settlements).to_contain_text(name)
        assert card.evaluate('node => node.scrollWidth <= node.clientWidth')
        if key == 'V2-618':
            expect(card.locator('.atlas-settlement-mentions li')).to_have_count(1)
            expect(card.locator('a[href$="/image/0-371.jpg"]')).to_have_count(1)
        if key == 'V2-772':
            expect(card).not_to_contain_text('Ново-Полтавка')
            expect(card).not_to_contain_text('Тополинский приход')
    expect(settlements).to_contain_text('Предположительно · Григорьевка')
    expect(settlements).not_to_contain_text('Предположительно · Ананьевка')
    expect(page.locator('.atlas-place-pin, .place-key')).to_have_count(0)
    page.locator('[data-view="krai"]').click()
    for query in ('Аджамский', 'Плосская', 'Аджамка', 'Аджамовский', 'Аджамовка',
                  'Аджамовка Хабарский', 'Аджамовка № 500'):
        plots.fill(query)
        expect(rows).to_have_count(1)
        expect(rows.first.locator('.atlas-row-name')).to_have_text('Семенушки')
        expect(rows.first.locator('.atlas-row-alias')).to_contain_text('Аджамовка')
        expect(rows.first).to_have_attribute('data-pick', 'V2-500')
    plots.press('Enter')
    expect(card.locator('h3')).to_have_text('Семенушки')
    expect(page.locator('.atlas-pin.active[data-plot="V2-500"]')).to_have_attribute('data-caption', '500')
    expect(card.locator('dt').filter(has_text='Населённые пункты на участке').locator('+ dd')).to_contain_text('Аджамовка')
    expect(card.locator('dl')).to_contain_text('Тополинская')
    expect(card.locator('.atlas-settlement-mentions')).to_contain_text('Подсосновская')
    expect(card).to_contain_text('676 жителей')
    expect(card).to_contain_text('Документального подтверждения пока нет')
    expect(card.locator('a[href$="/image/0-373.jpg"]')).to_have_count(1)
    assert '/src/parishes.json' not in requests
    card.get_by_role('button', name='Новоильинка · Покровская церковь').click()
    expect(toggle).to_be_checked()
    expect(parishes).to_have_count(1)
    expect(parishes.first).to_contain_text('Плосская (Аджамка)')
    expect(card.locator('h3')).to_have_text('Новоильинка')
    expect(card.locator('a[href="https://altarchives.ru/case/527800679"]')).to_have_count(1)
    card.get_by_role('button', name='Аджамовка · участок № 500 «Семенушки»').click()
    expect(card.locator('h3')).to_have_text('Семенушки')
    toggle.check()
    expect(card).to_be_hidden()
    cases = card.locator('.atlas-parish-cases li')
    church_select = card.locator('select.atlas-church-select')
    znamenskaya = cases.locator('a[href="https://altarchives.ru/case/527580439"]')
    petropavlovskaya = cases.locator('a[href="https://altarchives.ru/case/527580019"]')
    churches.fill('Барнаул Знаменская')
    churches.press('Enter')
    expect(card.locator('h3')).to_have_text('Барнаул')
    expect(znamenskaya).to_be_visible()
    expect(petropavlovskaya).to_have_count(0)
    churches.fill('Барнаул')
    expect(parishes.get_by_text('Барнаул', exact=True)).to_have_count(1)
    expect(church_select).to_have_value('parish-527580439')
    church_select.select_option('parish-527580019')
    expect(church_select).to_have_value('parish-527580019')
    expect(petropavlovskaya).to_be_visible()
    expect(znamenskaya).to_have_count(0)
    assert card.evaluate('node => node.scrollWidth <= node.clientWidth')

    for query in ('Зятькова Речка', 'Зятькова Речка Богородская'):
        churches.fill(query)
        expect(parishes).to_have_count(1)
        churches.press('Enter')
        expect(card.locator('h3')).to_have_text('Зятькова Речка')
        expect(church_select).to_have_count(0)
        expect(card).to_contain_text('Зятьково-Реченский')
        expect(cases.locator('a[href^="https://altarchives.ru/case/"]')).to_have_count(10)
        for number in ('2870', '2819'):
            note = cases.filter(has_text='д. ' + number).locator('.atlas-case-note')
            expect(note).to_be_visible()
            expect(note).not_to_be_empty()

    for name in ('Покрповская', 'Покровская'):
        churches.fill('Волчиха ' + name)
        # Усть-Волчиха также соответствует поиску по части названия.
        village = parishes.filter(has=page.get_by_text('Волчиха', exact=True))
        expect(village).to_have_count(1)
        village.click()
        expect(card.locator('h3')).to_have_text('Волчиха')
        expect(cases).to_have_count(28)
        expect(cases.locator('a[href="https://altarchives.ru/case/527764919"]')).to_have_count(1)

    churches.fill('Тальменка')
    expect(parishes.first.locator('.atlas-row-name')).to_have_text('Тальменка')
    churches.press('Enter')
    expect(card.locator('h3')).to_have_text('Тальменка')
    expect(cases).to_have_count(122)
    expect(card.locator('a[href="https://altarchives.ru/case/527575759"]')).to_be_visible()
    expect(card.locator('a[href="https://altarchives.ru/case/527656519"]')).to_have_count(0)
    expect(card.locator('a[href="https://archtomsk.tomica.ru/object/30450302"]')).to_have_count(1)
    expect(cases.filter(has_text='Оцифровано')).to_have_count(18)
    page.locator('.atlas-parish-pin.active:visible').click()
    card.locator('.atlas-unpin').click()
    expect(card).to_be_hidden()
    page.locator('[data-view="historical"]').click()
    churches.fill('Локоть')
    villages = parishes.filter(has=page.get_by_text('Локоть', exact=True))
    expect(villages).to_have_count(2)
    for volost, count in [('Локтевская', 41), ('Поповическая', 9)]:
        villages.filter(has_text=volost).click()
        expect(card.locator('h3')).to_have_text('Локоть')
        expect(card.locator('dl')).to_contain_text(volost)
        expect(cases).to_have_count(count)

    churches.fill('Карасук')
    kokshi = parishes.filter(has_text='Кокши')
    expect(kokshi).to_contain_text('В составе прихода в 1914 г.')
    kokshi.click()
    expect(cases.filter(has_text='Карасук')).to_have_count(3)
    churches.fill('Загайново')
    parishes.filter(has_text='Николаевская церковь').click()
    expect(card.locator('dl')).to_contain_text('Боровлянская')
    churches.press('Escape')
    expect(card).to_be_hidden()
    toggle.uncheck()
    expect(plots).to_be_visible()
    assert requests.count('/src/parishes.json') == (0 if offline else 1), requests
    assert page.evaluate('document.documentElement.scrollWidth <= window.innerWidth')


def check_retry(page, url):
    page.route('**/src/tiles/preview/outer-4_2.webp*', lambda route: route.abort(), times=1)
    page.route('**/src/tiles/map-1911-1.webp*', lambda route: route.abort(), times=1)
    page.route('**/src/parishes.json*', lambda route: route.fulfill(status=503), times=1)
    page.goto(url)
    page.locator('[data-view="historical"]').click()
    status = page.locator('.atlas-tile-status')
    status.get_by_role('button', name='Повторить').click()
    expect(page.locator('.atlas-sheet image[href^="src/tiles/preview/outer-"]')).to_have_count(8)
    expect(status).to_be_hidden()
    page.locator('[data-view="krai"]').click()
    for _ in range(3):
        page.locator('[data-zoom="1"]').click()
    medium = page.locator('.atlas-sheet image[href*="-medium.webp"]')
    expect(medium).to_have_count(4)
    plots = page.locator('#altai-search')
    plots.fill('Демидовка№34')
    plots.press('Enter')
    expect(status.get_by_role('button', name='Повторить')).to_be_visible()
    expect(medium).to_have_count(4)
    page.evaluate("window.dispatchEvent(new Event('online'))")
    expect(page.locator('.atlas-sheet image[href^="src/tiles/map-1911-1.webp"]')).to_have_count(1)
    expect(status).to_be_hidden()
    page.locator('#altai-parishes').check()
    churches = page.locator('#altai-parish-search')
    churches.fill('Тальменка')
    churches.press('Enter')
    card = page.locator('.atlas-detail')
    expect(card.locator('h3')).to_have_text('Тальменка')
    card.get_by_role('button', name='Повторить').click()
    expect(card.locator('a[href="https://altarchives.ru/case/527575759"]')).to_be_visible()
    expect(card.get_by_role('button', name='Повторить')).to_have_count(0)


if __name__ == '__main__':
    handler = partial(LocalFiles, directory=str(ROOT))
    with ThreadingHTTPServer(('127.0.0.1', 0), handler) as server, sync_playwright() as pw:
        Thread(target=server.serve_forever, daemon=True).start()
        online_url = f'http://127.0.0.1:{server.server_port}/'
        browser = pw.chromium.launch(channel='chrome')
        errors = []
        for offline, url in [(False, online_url), (True, (ROOT / 'offline.html').as_uri())]:
            for width, height in [(1440, 900), (820, 768), (390, 844)]:
                page = browser.new_page(viewport={'width': width, 'height': height},
                                        is_mobile=width < 790, has_touch=width < 790, offline=offline)
                page.on('pageerror', lambda error: errors.append(str(error)))
                check_atlas(page, url, offline)
                assert not errors, errors
                page.close()
                print(f'{"Автономно" if offline else "Сайт"}, {width} × {height} — OK')
        page = browser.new_page(viewport={'width': 1440, 'height': 900})
        page.on('pageerror', lambda error: errors.append(str(error)))
        check_retry(page, online_url)
        page.goto((ROOT / 'index.html').as_uri() + '#place-adzhamovka')
        expect(page.locator('.atlas-detail h3')).to_have_text('Семенушки')
        assert page.url.endswith('/offline.html#place-adzhamovka')
        page.goto(online_url + '#V2-500')
        expect(page.locator('.atlas-detail h3')).to_have_text('Семенушки')
        expect(page.locator('.atlas-detail dl')).to_contain_text('Аджамовка')
        page.goto(online_url + '#5-3-Барнаульский-87-map-only')
        expect(page.locator('.atlas-detail h3')).to_have_text('Плавучий')
        expect(page.locator('.atlas-detail dl')).to_contain_text('Алексеевский')
        expect(page.locator('[data-view="historical"]')).to_have_attribute('aria-pressed', 'true')
        assert not errors, errors
        print('Масштабы, восстановление загрузки листов и дел, открытие локального файла — OK')
        browser.close()
        server.shutdown()
