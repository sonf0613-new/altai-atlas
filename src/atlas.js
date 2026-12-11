
(() => {
  const root = document.getElementById('altai-atlas');
  const $ = selector => root.querySelector(selector);
  const data = JSON.parse($('#altai-atlas-data').textContent);
  if (data.parishes.url && location.protocol === 'file:') {
    location.replace('offline.html' + location.hash);
    return;
  }
  $('.atlas-download').hidden = !data.parishes.url;
  const urls = data.urls;
  const map = $('.atlas-map');
  const svg = $('.atlas-geography');
  const pane = $('.atlas-detail');
  const pins = $('.atlas-pins');
  const labels = $('.atlas-labels');
  const list = $('.atlas-list');
  const search = $('#altai-search');
  const parishToggle = $('#altai-parishes');
  const parishPins = $('.atlas-parish-pins');
  const parishIndex = $('#altai-parish-index');
  const parishSearch = $('#altai-parish-search');
  const parishList = parishIndex.querySelector('.atlas-list');
  const readout = $('.atlas-map-readout');
  const layer = $('.atlas-sheet');
  const mapLayers = $('.atlas-map-layers');
  const regionFill = $('.atlas-region-fill');
  const sheetSelector = $('#altai-sheet');
  const exampleOrder = ['443', '436', '444', '435'];
  const scaleText = $('.atlas-scale b');
  const scaleLine = $('.atlas-scale span');
  const views = {krai:data.modern, historical:data.historical, ...data.sheetViews};
  for (const key of Object.keys(data.sheetViews)) {
    const option = document.createElement('option');
    option.value = key;
    option.textContent = 'Лист ' + data.sheetNames[key];
    sheetSelector.append(option);
  }
  sheetSelector.addEventListener('change', () => selectView(sheetSelector.value || 'krai'));
  const formatNumber = Intl.NumberFormat('ru-RU');
  const sorted = [...data.figures].sort((a, b) => a.title.localeCompare(b.title, 'ru'));
  const priority = record => record.featured ? exampleOrder.indexOf(record.num) : exampleOrder.length;
  const mapOrder = [...sorted].sort((a, b) => priority(a) - priority(b));
  const records = new Map(sorted.map(record => [record.key, record]));
  const paths = new Map();
  const pinNodes = new Map();
  const parishes = data.parishes.entries;
  const parishRecords = new Map(parishes.map(record => [record.id, record]));
  const parishNodes = new Map();
  let width = 0, height = 0;
  let camera = {x:0, y:0, scale:11};
  let view = 'krai';
  let fitOverview = true;
  let pinned = null;
  let hover = null;
  let presented = undefined;
  let matches = sorted;
  let matchIds = new Set(matches.map(record => record.key));
  let selectedParish = null;
  let parishMatches = [];
  let animation = 0;

  function make(tag, name, text, parent) {
    const node = document.createElement(tag);
    if (name) node.className = name;
    if (text !== undefined) node.textContent = text;
    if (parent) parent.append(node);
    return node;
  }

  function addLink(parent, label, href) {
    if (!/^https?:\/\//i.test(href)) {
      make('span', '', label, parent);
      return;
    }
    const link = make('a', '', label, parent);
    link.href = href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
  }

  root.querySelectorAll('[data-source]').forEach(link => {
    const url = urls[link.dataset.source];
    if (/^https?:\/\//i.test(url)) link.href = url;
  });
  const evidenceCoverage = $('.atlas-evidence-coverage');
  const hasSpecificEvidence = record =>
    data.enrichment[record.key]?.some(row => row.kind === 'fact' || row.kind === 'case');
  const sitesWithEvidence = data.figures.filter(hasSpecificEvidence);
  const outlines = data.figures.filter(record => record.ring);
  const partialOutlines = data.figures.filter(record => record.edge);
  const partialCoverage = partialOutlines.length ? ` Карточек с видимой частью границы — ${partialOutlines.length}.` : '';
  const uncertainOutlines = outlines.filter(record => record.contourUncertain).length;
  const uncertainCoverage = uncertainOutlines ? ` Предположительных контуров среди них — ${uncertainOutlines}.` : '';
  const bookCount = data.figures.filter(record => record.page).length;
  evidenceCoverage.textContent = `Карточек с замкнутым контуром — ${outlines.length} из ${data.figures.length}.${uncertainCoverage}${partialCoverage} Карточек с дополнительными сведениями или архивными делами — ${sitesWithEvidence.length}. Со ссылкой на книгу Соболева — ${bookCount}.`;
  evidenceCoverage.hidden = false;
  const parishCoverage = $('.atlas-parish-coverage');
  const {pins: parishPoints, unmapped, matched: matchedCases, rows: sourceRows} = data.parishes.coverage;
  parishCoverage.textContent = `На карте ${parishPoints} точек. В указателе ещё ${unmapped} записей без координат. По селениям и приходам распределено ${formatNumber.format(matchedCases)} из ${formatNumber.format(sourceRows)} записей фонда 144 ГААК.`;
  parishCoverage.hidden = false;
  const unlinked = $('.atlas-parish-unlinked');
  const unlinkedList = unlinked.querySelector('ul');
  for (const {ref, title, url, scan} of data.parishes.unresolved) {
    const item = make('li', '', undefined, unlinkedList);
    addLink(item, [ref, title].filter(Boolean).join(' · ') || 'Карточка дела ГААК', url);
    if (scan) item.append(' · Оцифровано');
  }
  unlinked.hidden = !data.parishes.unresolved.length;
  regionFill.setAttribute('d', data.region);
  $('.atlas-region-clip').setAttribute('d', data.region);
  $('.atlas-region-line').setAttribute('d', data.region);
  const insideKrai = ([x, y]) => regionFill.isPointInFill(new DOMPoint(x, y));
  const kraiCities = data.cities.filter(([, x, y]) => insideKrai([x, y]));
  const kraiLabels = data.labels.filter(([, x, y]) => insideKrai([x, y]));
  const mercator = degrees => Math.asinh(Math.tan(degrees * Math.PI / 180));
  for (const record of parishes) {
    if (!record.coordinates) continue;
    const [lon, lat] = record.coordinates;
    record.xy = [(lon - 82.5) * 1000, (mercator(53) - mercator(lat)) * 180000 / Math.PI];
    record.inKrai = insideKrai(record.xy);
  }
  const kraiPins = new Set(sorted.filter(record => insideKrai(record.xy)).map(record => record.key));
  const isKraiPlot = key => kraiPins.has(key) || Object.hasOwn(data.kraiPlotBounds, key);
  const kraiRecords = sorted.filter(record => isKraiPlot(record.key));
  $('.atlas-water').setAttribute('d', data.water);
  $('.atlas-rivers').setAttribute('d', data.rivers);
  $('.atlas-roads').setAttribute('d', data.roads);
  root.querySelectorAll('.atlas-districts').forEach(path => path.setAttribute('d', data.districts));
  const opacity = $('#altai-opacity');
  const tileStatus = $('.atlas-tile-status');
  const tileMessage = tileStatus.querySelector('span');
  const retryTiles = tileStatus.querySelector('button');
  const tiles = [];
  for (const tile of data.images) {
    const [left, top, right, bottom] = tile.bounds;
    const img = document.createElementNS('http://www.w3.org/2000/svg', 'image');
    for (const [key,value] of Object.entries({x:left, y:top, width:right-left, height:bottom-top, preserveAspectRatio:'none'})) {
      img.setAttribute(key,value);
    }
    if (tile.levels) tiles.push({...tile, img, shown:-1, target:-1});
    else img.setAttribute('href', tile.url);
    layer.append(img);
  }

  function showTileStatus() {
    const pending = tiles.filter(tile => tile.target > tile.shown);
    const failed = pending.some(tile => tile.levels[tile.target].failed);
    const message = failed ? 'Часть карты не загрузилась.' : pending.length ? 'Загружаем детали карты…' : '';
    if (tileMessage.textContent !== message) {
      tileStatus.hidden = !message;
      tileMessage.textContent = message;
      retryTiles.hidden = !failed;
    }
  }

  function loadLevel(tile, index) {
    if (index <= tile.shown) return;
    const level = tile.levels[index];
    if (level.loading || level.failed) return;
    function display() {
      // Поздний ответ с миниатюрой не должен затереть уже полученный оригинал.
      if (index > tile.shown) {
        tile.img.setAttribute('href', level.url);
        tile.shown = index;
      }
    }
    if (index === 0 && !tile.outer) {
      display();
      return;
    }
    const image = new Image();
    level.loading = true;
    image.onload = () => {
      level.loading = false;
      display();
      showTileStatus();
    };
    image.onerror = () => {
      level.loading = false;
      level.failed = true;
      showTileStatus();
    };
    image.src = level.url;
  }

  function retryFailedTiles() {
    for (const tile of tiles) {
      for (const level of tile.levels) level.failed = false;
    }
    queuePaint();
  }
  window.addEventListener('online', retryFailedTiles);
  retryTiles.addEventListener('click', retryFailedTiles);

  let detailTimer;
  function updateTiles(x, y) {
    if (!tiles.length) return;
    const scale = camera.scale;
    for (const tile of tiles) {
      const [left, top, right, bottom] = tile.bounds;
      const visible = opacity.valueAsNumber > 0 && !(tile.outer && view === 'krai') &&
        right > x && bottom > y && left < x + width * scale && top < y + height * scale;
      if (!visible) {
        tile.target = -1;
        continue;
      }
      if (tile.target < 0) for (const level of tile.levels) level.failed = false;
      const pixels = (right - left) / scale * Math.min(devicePixelRatio, 1.5);
      tile.target = tile.levels.findIndex(level => !level.width || pixels <= level.width * 1.1);
      loadLevel(tile, 0);
    }
    showTileStatus();
    // Не запрашиваем оригиналы для промежуточных положений при прокрутке и перетаскивании.
    clearTimeout(detailTimer);
    if (tiles.some(tile => tile.target > tile.shown && tile.target > 0)) {
      detailTimer = setTimeout(() => {
        for (const tile of tiles) loadLevel(tile, tile.target);
      }, 180);
    }
  }

  function setOpacity() {
    layer.setAttribute('opacity', Number(opacity.value) / 100);
    $('.atlas-opacity output').value = opacity.value + '%';
    queuePaint();
  }
  opacity.addEventListener('input', setOpacity);
  setOpacity();

  const svgShapes = $('.atlas-shapes');
  for (const record of mapOrder) {
    const outline = record.ring ?? record.edge;
    if (outline) {
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', 'M' + outline.map(point => point.join(',')).join('L') + (record.ring ? 'Z' : ''));
      if (record.edge) path.classList.add('atlas-open-outline');
      if (record.contourUncertain) path.classList.add('atlas-uncertain-outline');
      path.dataset.plot = record.key;
      path.dataset.num = record.num;
      if (record.featured) path.classList.add('featured');
      svgShapes.append(path);
      paths.set(record.key, path);
    }
    const pin = make('button', 'atlas-pin' + (record.featured ? ' featured' : ''), undefined, pins);
    pin.type = 'button';
    pin.dataset.plot = record.key;
    pin.dataset.num = record.num;
    pin.setAttribute('aria-label', [record.title, '№ ' + record.num, record.county && record.county + ' уезд'].filter(Boolean).join(', '));
    make('i', '', '', pin).setAttribute('aria-hidden','true');
    pin.hidden = true;
    pinNodes.set(record.key, pin);
    pin.addEventListener('focus', () => setHover(record.key));
    pin.addEventListener('blur', () => setHover(null));
  }

  function screen(x, y) {
    return [(x - camera.x) / camera.scale + width / 2, (y - camera.y) / camera.scale + height / 2];
  }

  function inside(x, y, padding = 10) {
    return x >= padding && y >= padding && x <= width - padding && y <= height - padding;
  }

  function queuePaint() {
    if (!animation) animation = requestAnimationFrame(paint);
  }

  function sizeMap() {
    const old = width;
    width = map.clientWidth;
    height = map.clientHeight;
    if (fitOverview) frame(views[view]);
    else {
      if (old && width) camera.scale *= old / width;
      queuePaint();
    }
  }

  function selectView(key) {
    const regionChanged = (view === 'krai') !== (key === 'krai');
    view = key;
    fitOverview = true;
    sheetSelector.value = key === 'krai' ? '' : key;
    root.querySelectorAll('[data-view]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.view === key));
    });
    if (key === 'krai') mapLayers.setAttribute('clip-path', 'url(#altai-krai-clip)');
    else mapLayers.removeAttribute('clip-path');
    if (regionChanged) renderIndex();
    if (parishToggle.checked) renderParishIndex();
    frame(views[key]);
  }

  function frame(bounds) {
    const [x0, y0, x1, y1] = bounds;
    const margin = 1.10;
    const scale = Math.max((x1-x0) / Math.max(width-20,1), (y1-y0) / Math.max(height-20,1)) * margin;
    camera = {x:(x0+x1)/2, y:(y0+y1)/2, scale:Math.max(scale, .17)};
    queuePaint();
  }

  function zoom(nextScale, previousX, previousY, nextX = previousX, nextY = previousY) {
    const limit = Math.max(36, (data.historical[2]-data.historical[0]) * 2 / Math.max(width,1));
    const scale = Math.max(.12,Math.min(limit,nextScale));
    camera.x += (previousX - width/2) * camera.scale - (nextX - width/2) * scale;
    camera.y += (previousY - height/2) * camera.scale - (nextY - height/2) * scale;
    camera.scale = scale;
    fitOverview = false;
    queuePaint();
  }

  function paint() {
    animation = 0;
    if (!width || !height) return;
    const x = camera.x - width * camera.scale / 2;
    const y = camera.y - height * camera.scale / 2;
    svg.setAttribute('viewBox', [x,y,width*camera.scale,height*camera.scale].join(' '));
    updateTiles(x, y);
    if (map.getAttribute('aria-busy') === 'true') map.setAttribute('aria-busy', 'false');
    const occupied = [];
    const regional = view === 'krai';
    if (parishToggle.checked) paintParishes(occupied);
    const active = pinned || hover;
    const order = active ? [records.get(active), ...mapOrder.filter(record => record.key !== active)] : mapOrder;
    for (const record of order) {
      const button = pinNodes.get(record.key);
      if (!matchIds.has(record.key) || (regional && !kraiPins.has(record.key))) {
        button.hidden = true;
        continue;
      }
      const [sx, sy] = screen(...record.xy);
      if (!inside(sx,sy,11)) {
        button.hidden = true;
        continue;
      }
      const isActive = record.key === active;
      const caption = Boolean(isActive || (camera.scale < 4.4 && record.featured) || camera.scale < 2.7);
      const label = record.num;
      const markWidth = caption ? Math.max(27,10 + label.length*6) : 19;
      const visible = isActive || !occupied.some(([mx,my,mw]) => Math.abs(mx-sx) < (mw+markWidth)/2 && Math.abs(my-sy)<20);
      button.hidden = !visible;
      if (!visible) continue;
      occupied.push([sx,sy,markWidth]);
      button.style.left = sx + 'px';
      button.style.top = sy + 'px';
      if (caption) button.dataset.caption = label;
      else delete button.dataset.caption;
    }
    const labelFragment = document.createDocumentFragment();
    const textBounds = [];
    for (const [name, lx, ly, priority] of (regional ? kraiCities : data.cities)) {
      if (camera.scale > 11 && priority < 3) continue;
      if (camera.scale > 4.6 && priority < 2) continue;
      if (camera.scale > 1.9 && priority < 1) continue;
      const [sx, sy] = screen(lx,ly);
      const rightEdge = sx + name.length * 6.2 + 9;
      if (!inside(sx,sy,18) || rightEdge > width-7) continue;
      if (textBounds.some(([l,r,t]) => l < rightEdge && r+5 > sx && Math.abs(t-sy)<15)) continue;
      if (occupied.some(([mx,my,mw]) => mx+mw/2 > sx-3 && mx-mw/2 < rightEdge && Math.abs(my-sy)<12)) continue;
      const node = make('span', 'atlas-city'+(priority>=3?' major':''), name, labelFragment);
      node.style.left = sx + 'px';
      node.style.top = sy + 'px';
      textBounds.push([sx,rightEdge,sy]);
    }
    if (Number(opacity.value) < 95) {
      for (const [name, lx, ly] of (regional ? kraiLabels : data.labels)) {
        const [sx, sy] = screen(lx,ly);
        if (!inside(sx,sy,42) || occupied.some(([mx,my])=>Math.abs(mx-sx) < 63 && Math.abs(my-sy)<13)) continue;
        if (textBounds.some(([l,r,t])=>l<sx+36 && r>sx-36 && Math.abs(t-sy)<13)) continue;
        const node = make('span','atlas-lake',name,labelFragment);
        node.style.left = sx + 'px'; node.style.top = sy + 'px';
      }
    }
    labels.replaceChildren(labelFragment);
    const phi = Math.atan(Math.sinh(Math.asinh(Math.tan(53 * Math.PI/180)) - camera.y*(Math.PI/180000)));
    const kmPerPixel = (Math.PI / 180 * 6371 / 1000) * Math.cos(phi) * camera.scale;
    const scaleKm = [0.2,.5,1,2,5,10,20,50,100,200,500].filter(km=>km/kmPerPixel<=88).at(-1) || .1;
    scaleLine.style.width = scaleKm/kmPerPixel + 'px';
    scaleText.textContent = scaleKm >= 1 ? scaleKm + ' км' : Math.round(scaleKm*1000) + ' м';
  }

  function setHover(num) {
    if (selectedParish) return;
    const next = matchIds.has(num) ? num : null;
    if (hover === next) return;
    hover = next;
    show();
  }

  function settlementName({names: [name, ...variants], provisional}, short = false) {
    const label = short || !variants.length ? name : name + ' (' + variants.join(', ') + ')';
    return provisional ? 'Предположительно · ' + label : label;
  }

  function show() {
    if (selectedParish) {
      const presentation = 'parish:' + selectedParish.id;
      if (presented === presentation) return;
      const previous = presented?.split(':')[0];
      paths.get(previous)?.classList.remove('active');
      pinNodes.get(previous)?.classList.remove('active');
      presented = presentation;
      readout.hidden = true;
      showParish(selectedParish);
      return;
    }
    const active = pinned || hover;
    const presentation = [active, active === pinned ? 'pinned' : 'preview', view === 'krai'].join(':');
    readout.hidden = !hover;
    if (hover) {
      const record = records.get(hover);
      readout.textContent = '№ ' + record.num + ' · ' + record.title;
    }
    if (presented === presentation) return;
    const previous = presented?.split(':')[0];
    paths.get(previous)?.classList.remove('active');
    pinNodes.get(previous)?.classList.remove('active');
    paths.get(active)?.classList.add('active');
    pinNodes.get(active)?.classList.add('active');
    presented = presentation;
    const record = records.get(active);
    pane.classList.remove('atlas-parish-card');
    pane.hidden = !record;
    if (!record) {
      pane.replaceChildren();
      queuePaint();
      return;
    }
    const body = document.createDocumentFragment();
    const head = make('div','atlas-detail-top',undefined,body);
    make('h3','',record.title,head);
    if (active === pinned) {
      const close = make('button','btn atlas-unpin','×',head);
      close.type = 'button';
      close.setAttribute('aria-label','Открепить карточку');
      close.addEventListener('click',() => {
        pinned = hover = null;
        show();
        updateListState();
        search.focus({preventScroll:true});
      });
    }
    showPlot(record, body);
    pane.replaceChildren(body);
    pane.scrollTop = 0;
    queuePaint();
  }

  function openPlot(key) {
    if (!records.has(key)) return;
    if (parishToggle.checked) parishToggle.click();
    if (view === 'krai' && !isKraiPlot(key)) selectView('historical');
    if (!matchIds.has(key)) {
      search.value = '';
      renderIndex();
    }
    pick(key, true);
  }

  function linkedRecord(parent, key, label) {
    const button = make('button', 'btn', label, parent);
    button.type = 'button';
    button.addEventListener('click', () => openPlot(key));
  }

  function showSettlement(place, item) {
    make('p', 'atlas-evidence-title', settlementName(place), item);
    if (place.location) make('p', '', place.location, item);
    if (place.adminYear) {
      make('p', '', `${place.adminYear} г. · ${place.volost} волость, ${place.county} уезд`, item);
    }
    const parish = parishRecords.get(place.parish1914);
    if (parish) {
      addLink(item, '1914 г. · ' + place.member1914 + ' · ' + parish.directory.parish + ' приход', parish.directory.url);
      const links = make('div', 'atlas-detail-links', undefined, item);
      const button = make('button', 'btn', parishTitle(parish), links);
      button.type = 'button';
      button.addEventListener('click', () => {
        parishSearch.value = place.names[0];
        if (parishToggle.checked) renderParishIndex();
        else parishToggle.click();
        pickParish(parish, true);
      });
    }
    const links = make('div', 'atlas-detail-links', undefined, item);
    for (const {label, url, text} of place.sources) {
      if (text) make('p', '', text, links);
      addLink(links, label, url);
    }
  }

  function showPlot(record, body) {
    const bookRecord = record.page ? ' · Книга Соболева № ' + record.id : '';
    make('p', 'atlas-records', 'Карта 1911 г. № ' + record.num + bookRecord, body);
    if (record.earlyNumbers?.length) {
      const numbers = make('div', 'atlas-records atlas-early-numbers', undefined, body);
      for (const {number, source, reference} of record.earlyNumbers) {
        const {label, url, citation} = data.earlyNumberSources[source];
        const line = make('div', '', undefined, numbers);
        addLink(line, `№ ${number} · ${label}`, url);
        make('small', '', [citation, reference].filter(Boolean).join(' · '), line);
      }
    }
    if (record.entry) make('p','atlas-entry','«'+record.entry+'»',body);
    const pageStart = record.printed?.[0] ?? record.page*2-36;
    const pageEnd = record.printed?.[1] ?? (record.endPage || record.page)*2-35;
    const bookUrl = record.page ? urls.book+'#page='+record.page : '';
    const bookPages = 'с. '+pageStart+'–'+pageEnd;
    const recordedSettlements = record.settlements ?? (record.village && bookUrl ? [{
      names: [record.village],
      sources: [{ label: 'Соболев, ' + bookPages, url: bookUrl }],
    }] : []);
    const settlements = [...recordedSettlements].sort((a, b) =>
      Number(!!a.provisional) - Number(!!b.provisional) || a.names[0].localeCompare(b.names[0], 'ru'));
    const facts = make('dl','',undefined,body);
    const fact = (term, value) => {
      if (!value) return;
      make('dt','',term,facts);
      return make('dd','',value,facts);
    };
    const wide = settlements.length > 1 || settlements.some(place => place.note) ? 'atlas-settlements' : '';
    make('dt', wide, 'Населённые пункты на участке', facts);
    const settlementFact = make('dd', wide, settlements.length ? '' : 'Сведения пока отсутствуют', facts);
    for (const place of settlements) {
      make('div', '', settlementName(place), settlementFact);
      if (place.note) make('p', 'atlas-detail-note', place.note, settlementFact);
    }
    fact('Уезд', record.county);
    fact('Волость',record.volost);
    fact('Тип участка по книге', record.plotType);
    if (record.year) fact('Раздел книги',record.year+' год');
    fact('Ближайшее селение',record.near);
    fact('Сельское общество',record.society ? record.society+' (1913)' : '');
    if (record.dates) {
      const [settled, society] = record.dates.split('/');
      fact('Начало заселения', settled && settled+' г.');
      fact('Образование общества', society && society+' г.');
    }
    fact('Ёмкость',/^\d+$/.test(record.cap) ? formatNumber.format(+record.cap)+' душевых долей' : record.cap);
    const [total, useful] = record.area ?? [];
    const land = [];
    if (total != null) land.push(formatNumber.format(total) + ' дес.');
    if (useful != null) land.push('удобных ' + formatNumber.format(useful) + ' дес.');
    fact('Земля', land.join(', '));
    if (record.note) make('p','atlas-detail-note',record.note,body);
    const contourNote = record.contourNote || (!record.ring && !record.edge ? 'Точка показывает приблизительное положение.' : '');
    if (contourNote) make('p','atlas-detail-note',contourNote,body);
    const links = make('div','atlas-detail-links',undefined,body);
    if (bookUrl) addLink(links, 'Книга, ' + bookPages, bookUrl);
    for (const sheet of record.sourceSheets ?? [record.sheet]) {
      addLink(links,'Лист ' + data.sheetNames[sheet],urls.sheets[sheet]);
    }
    for (const key of record.contourPeers ?? []) {
      if (view === 'krai' && !isKraiPlot(key)) continue;
      const other = records.get(key);
      linkedRecord(links, key, 'Карточка № ' + other.num);
    }
    if (record.endPage) addLink(links,'Продолжение',urls.book+'#page='+record.endPage);
    if (record.society) addLink(links,'Объявление 1913 г.',urls.announcement);
    if (record.otherPage) addLink(links,'Прирезка, с. 530–531',urls.book+'#page='+record.otherPage);
    for (const related of record.related ?? []) {
      addLink(links, related.label ?? 'Книга № ' + related.id + ' (' + related.year + ')', urls.book + '#page=' + related.page);
    }
    showEvidence(record, body, settlements);
  }

  function showEvidence(record, body, settlements) {
    const group = make('section', 'atlas-evidence', undefined, body);
    make('h4', '', 'Сведения и документы', group);
    if (record.groupMembers?.length) {
      const members = make('details', '', undefined, group);
      make('summary', '', 'Записи по отдельным участкам (' + record.groupMembers.length + ')', members);
      const memberList = make('ul', 'atlas-evidence-list', undefined, members);
      for (const member of record.groupMembers) {
        const item = make('li', '', undefined, memberList);
        make('p', 'atlas-evidence-title', '№ ' + member.num + ' · ' + member.title, item);
        const area = formatNumber.format(member.area[0]) + ' дес., удобных ' + formatNumber.format(member.area[1]) + ' дес.';
        make('p', '', area + (member.settled ? ' · заселение с ' + member.settled + ' г.' : ''), item);
        addLink(item, 'Соболев № ' + member.id + ', с. ' + (member.page*2-36) + '–' + (member.page*2-35), urls.book+'#page='+member.page);
      }
    }
    if (settlements.length) {
      const mentions = make('details', 'atlas-settlement-mentions', undefined, group);
      mentions.open = settlements.some(place => place.parish1914) ||
        settlements.reduce((count, place) => count + place.sources.length, 0) <= 2;
      make('summary', '', 'Упоминания населённых пунктов', mentions);
      const list = make('ul', 'atlas-evidence-list', undefined, mentions);
      for (const place of settlements) {
        showSettlement(place, make('li', '', undefined, list));
      }
    }
    const evidence = data.enrichment[record.key] ?? [];
    function makeList(items, target) {
      const list = make('ul', 'atlas-evidence-list', undefined, target);
      for (const row of items) {
        const item = make('li', '', undefined, list);
        const prefix = row.kind === 'candidate' ? 'Возможное соответствие. ' : '';
        make('p', 'atlas-evidence-title', prefix + row.title, item);
        if (row.text) {
          const paragraph = make('p', '', undefined, item);
          let remaining = row.text;
          for (const [label, href] of Object.entries(row.inlineLinks ?? {})) {
            const start = remaining.indexOf(label);
            paragraph.append(remaining.slice(0, start));
            addLink(paragraph, label, href);
            remaining = remaining.slice(start + label.length);
          }
          paragraph.append(remaining);
        }
        if (row.url) addLink(item, row.citation, row.url);
        else make('p', 'atlas-detail-note', row.citation, item);
      }
    }
    const visibleCount = 2;
    if (evidence.length) makeList(evidence.slice(0, visibleCount), group);
    if (evidence.length > visibleCount) {
      const more = make('details', '', undefined, group);
      make('summary', '', 'Ещё записи (' + (evidence.length - visibleCount) + ')', more);
      makeList(evidence.slice(visibleCount), more);
    }
    if (!hasSpecificEvidence(record)) {
      const area = record.county === 'Кузнецкий' && Number(record.year) > 1909 ? 'Алтайский округ' : record.county;
      const catalog = data.countyCatalog[area];
      if (catalog && !evidence.some(row => row.kind === 'catalog')) {
        const [title, year, citation, url] = catalog;
        makeList([{kind:'catalog', title, text:year + '. Дело по территории. Наличие сведений об этом участке требует проверки.', citation, url}], group);
      }
      const volostPage = data.volostPages[record.county + '|' + record.volost];
      const gazetteer = volostPage ?? urls.gazetteers[record.county];
      if (gazetteer) {
        const sources = make('div', 'atlas-detail-links', undefined, group);
        addLink(sources, volostPage ? 'Список 1911 года по волости' : 'Список 1911 года по уезду', gazetteer);
      }
    }
  }

  function revealCard() {
    const top = pane.getBoundingClientRect().top;
    if (top < 0 || top > window.innerHeight - 80) {
      pane.scrollIntoView({block:'start', behavior:'instant'});
    }
  }

  function pick(num, move = false) {
    if (!records.has(num) || (view === 'krai' && !isKraiPlot(num))) return;
    selectedParish = null;
    pinned = num;
    hover = null;
    const record = records.get(num);
    if (move) {
      const clipped = view === 'krai' && data.kraiPlotBounds[num];
      const bounds = (clipped || record.bounds)?.map((value,index)=>value+(index<2?-90:90));
      const focused = bounds && Math.max(bounds[2]-bounds[0],bounds[3]-bounds[1]) > 250;
      const [x, y] = clipped ? [(clipped[0]+clipped[2])/2, (clipped[1]+clipped[3])/2] : record.xy;
      fitOverview = false;
      frame(focused ? bounds : [x-130,y-130,x+130,y+130]);
    }
    show();
    updateListState();
    revealCard();
  }

  function updateListState() {
    list.querySelectorAll('button').forEach(button => {
      button.setAttribute('aria-pressed',String(button.dataset.pick === pinned));
    });
    parishList.querySelectorAll('button').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.parish === selectedParish?.id));
    });
  }

  function normalize(text) {
    return String(text ?? '').toLocaleLowerCase('ru').replaceAll('ё','е').replaceAll('ѣ','е')
      .replaceAll('і','и').replace(/ъ(?!\p{L})/gu,'').replace(/\b(iv|vi|v)[–—-](\d+)\b/g, '$1$2')
      .replace(/[–—-]/g,' ').trim();
  }

  function parishTitle(record) {
    return record.church ? record.place + ' · ' + record.church : record.place;
  }

  const parishSettlements = sorted.flatMap(plot => (plot.settlements ?? [])
    .filter(place => place.parish1914).map(place => ({plot, place})));
  const parishMembers = new Map(parishes.map(record => [record, (record.directory?.members ?? []).map(name => {
    const match = parishSettlements.find(({place}) => place.parish1914 === record.id && place.member1914 === name);
    const names = match?.place.names ?? [];
    const label = match && names[0] !== name ? names[0] + ' · ' + name : name;
    return {label, match, search: normalize([name, ...names].join(' '))};
  })]));
  const parishDescriptions = new Map(parishes.map(record => [record, normalize([
    parishTitle(record), ...record.names, ...record.volosts, ...record.counties,
    ...(record.churchAliases ?? []), ...(record.searchAliases ?? []), record.directory?.parish, record.directory?.temple
  ].join(' '))]));

  // Координаты относятся к селению. Списки дел разных храмов остаются раздельными.
  const parishSites = new Map();
  for (const record of parishes) {
    const key = record.coordinates?.join(',') ?? record.id;
    if (!parishSites.has(key)) parishSites.set(key, {key, records: []});
    const site = parishSites.get(key);
    site.records.push(record);
    record.site = site;
  }
  const caseCount = record => record.caseCount ?? record.cases.length;
  for (const site of parishSites.values()) {
    site.records.sort((a, b) => Number(Boolean(b.church)) - Number(Boolean(a.church)) ||
      Number(Boolean(b.directory)) - Number(Boolean(a.directory)) ||
      Number(Boolean(b.sources.length)) - Number(Boolean(a.sources.length)) || caseCount(b) - caseCount(a));
  }

  function renderParishIndex() {
    const tokens = normalize(parishSearch.value).split(/\s+/).filter(Boolean);
    parishMatches = [];
    const memberMatches = new Map();
    let available = 0;
    for (const site of parishSites.values()) {
      const first = site.records[0];
      site.matches = [];
      if (view === 'krai' && first.xy && !first.inKrai) continue;
      available++;
      const viaMembers = new Map();
      for (const record of site.records) {
        const description = parishDescriptions.get(record);
        const missing = tokens.filter(token => !description.includes(token));
        if (!missing.length) {
          site.matches.push(record);
        } else {
          const members = parishMembers.get(record).filter(member => missing.every(token => member.search.includes(token)));
          if (members.length) viaMembers.set(record, members.map(member => member.label));
        }
      }
      const direct = site.matches.length > 0;
      site.matches.push(...viaMembers.keys());
      const chosen = site.matches.includes(selectedParish) ? selectedParish : site.matches[0];
      if (!chosen) continue;
      if (direct) parishMatches.push(chosen);
      else memberMatches.set(chosen, viaMembers.get(chosen));
    }
    // Сначала показываем сами приходы, затем совпадения по входившим в них селениям.
    if (tokens.length) {
      const priority = record => {
        const name = normalize(record.place);
        return name === tokens[0] ? 2 : name.startsWith(tokens[0]) ? 1 : 0;
      };
      parishMatches.sort((a, b) => priority(b) - priority(a));
    }
    parishMatches.push(...memberMatches.keys());
    if (!parishMatches.includes(selectedParish)) selectedParish = null;
    if (selectedParish) presented = undefined;
    const items = document.createDocumentFragment();
    for (const record of parishMatches) {
      const row = make('button', 'atlas-row', undefined, items);
      row.type = 'button';
      row.dataset.parish = record.id;
      row.setAttribute('aria-pressed', String(record === selectedParish));
      make('span', 'atlas-row-name', record.place, row);
      if (record.xy) make('i', 'atlas-parish-dot', undefined, row).setAttribute('aria-hidden', 'true');
      else make('span', 'atlas-row-num', 'Без точки', row);
      const labels = record.site.matches.map(r => r.church || 'Без указания храма');
      const churches = labels.length > 1 ? labels.slice(0, 2).join(', ') + (labels.length > 2 ? '…' : '') : record.church;
      const description = [churches, record.volosts.join(', '), record.counties.join(', ')].filter(Boolean).join(' · ');
      if (description) make('span', 'atlas-row-alias', description, row);
      if (record.locationNote) make('span', 'atlas-row-alias', 'Привязка требует проверки', row);
      if (memberMatches.has(record)) {
        make('span', 'atlas-row-alias', 'В составе прихода в 1914 г. — ' + memberMatches.get(record).join(', '), row);
      }
    }
    if (!parishMatches.length) make('p', 'atlas-empty', 'Приходы не найдены.', items);
    parishIndex.querySelector('output').value = tokens.length ? parishMatches.length + ' из ' + available : String(available);
    parishList.replaceChildren(items);
    parishList.scrollTop = 0;
    show();
    queuePaint();
  }

  function paintParishes(occupied) {
    const visible = new Set();
    const order = selectedParish ? [selectedParish, ...parishMatches.filter(record => record !== selectedParish)] : parishMatches;
    for (const record of order) {
      if (!record.xy) continue;
      const [x, y] = screen(...record.xy);
      if (!inside(x, y, 13) || occupied.some(([px, py]) => Math.abs(x - px) < 14 && Math.abs(y - py) < 14)) continue;
      occupied.push([x, y, 25]);
      let button = parishNodes.get(record.site.key);
      if (!button) {
        button = make('button', 'atlas-pin atlas-parish-pin', undefined, parishPins);
        button.type = 'button';
        make('i', 'atlas-parish-dot', undefined, button).setAttribute('aria-hidden', 'true');
        parishNodes.set(record.site.key, button);
      }
      if (button.dataset.parish !== record.id) {
        button.dataset.parish = record.id;
        button.title = parishTitle(record) + (record.locationNote ? ' · Привязка требует проверки' : '');
        button.setAttribute('aria-label', button.title);
      }
      button.classList.toggle('active', record === selectedParish);
      button.style.left = x + 'px';
      button.style.top = y + 'px';
      button.hidden = false;
      visible.add(record.site.key);
    }
    for (const [id, button] of parishNodes) button.hidden = !visible.has(id);
  }

  function pickParish(record, move = false) {
    pinned = hover = null;
    selectedParish = record;
    if (move && record.xy) {
      const [x, y] = record.xy;
      fitOverview = false;
      frame([x - 240, y - 240, x + 240, y + 240]);
    }
    show();
    updateListState();
    queuePaint();
    revealCard();
  }

  let casesRequest;
  function loadCases() {
    if (!casesRequest) {
      casesRequest = fetch(data.parishes.url).then(response => {
        if (!response.ok) throw new Error('HTTP ' + response.status);
        return response.json();
      }).then(({entries}) => {
        const byId = new Map(entries.map(({id, cases}) => [id, cases]));
        if (parishes.some(({id}) => !Array.isArray(byId.get(id)))) throw new Error('Неполный список дел');
        for (const row of parishes) row.cases = byId.get(row.id);
      }).catch(error => {
        casesRequest = null;
        throw error;
      });
    }
    return casesRequest;
  }

  function renderCases(record, archives) {
    if (!record.cases) {
      const status = make('p', 'atlas-detail-note', 'Загружаем архивные дела…', archives);
      status.setAttribute('role', 'status');
      loadCases().then(() => {
        if (!archives.isConnected) return;
        status.remove();
        renderCases(record, archives);
      }, () => {
        if (!archives.isConnected) return;
        status.textContent = 'Не удалось загрузить список дел. ';
        const retry = make('button', 'btn', 'Повторить', status);
        retry.type = 'button';
        retry.addEventListener('click', () => {
          status.remove();
          renderCases(record, archives);
        });
      });
      return;
    }
    const named = record.cases.filter(c => !c.placeOnly);
    const byPlace = record.cases.filter(c => c.placeOnly);
    renderCaseGroups(named, archives);
    if (byPlace.length) {
      make('h4', 'atlas-by-place', 'По селению · принадлежность к приходу уточняется', archives);
      renderCaseGroups(byPlace, archives);
    }
  }

  function renderCaseGroups(records, archives) {
    const groups = new Map();
    for (const recordCase of records) {
      if (!groups.has(recordCase.archive)) groups.set(recordCase.archive, []);
      groups.get(recordCase.archive).push(recordCase);
    }
    for (const [archive, cases] of groups) {
      const group = make('details', '', undefined, archives);
      group.open = archive === 'ГААК' || groups.size === 1;
      make('summary', '', archive + ' · ' + cases.length, group);
      const caseList = make('ul', 'atlas-evidence-list atlas-parish-cases', undefined, group);
      for (const archiveCase of cases) {
        const row = make('li', '', undefined, caseList);
        const label = [archiveCase.ref, archiveCase.years].filter(Boolean).join(' · ');
        addLink(row, label, archiveCase.url);
        if (archiveCase.note) make('p', 'atlas-detail-note atlas-case-note', archiveCase.note, row);
        make('p', 'atlas-detail-note', [archiveCase.title, archiveCase.shared && 'Сборное дело',
          archiveCase.scan && 'Оцифровано'].filter(Boolean).join(' · '), row);
      }
    }
  }

  function showParish(record) {
    const body = document.createDocumentFragment();
    const head = make('div', 'atlas-detail-top', undefined, body);
    make('h3', '', record.place, head);
    const close = make('button', 'btn atlas-unpin', '×', head);
    close.type = 'button';
    close.setAttribute('aria-label', 'Закрыть карточку прихода');
    close.addEventListener('click', () => {
      selectedParish = null;
      show();
      updateListState();
      const marker = parishNodes.get(record.site.key);
      (marker && !marker.hidden ? marker : parishSearch).focus({preventScroll: true});
    });
    const options = record.site.matches;
    if (options.length > 1) {
      const label = make('label', 'atlas-church-label', 'Храм или община по описи', body);
      const select = make('select', 'atlas-church-select', undefined, label);
      for (const other of options) {
        const sameName = options.some(item => item !== other && item.church === other.church);
        const parts = [other.church || 'Дела без указания храма'];
        if (sameName) parts.push(other.volosts.join(', '), other.counties.join(', '));
        const option = make('option', '', parts.filter(Boolean).join(' · '), select);
        option.value = other.id;
        option.selected = other === record;
      }
      select.addEventListener('change', () => {
        selectedParish = parishRecords.get(select.value);
        const scroll = parishList.scrollTop;
        renderParishIndex();
        parishList.scrollTop = scroll;
        pane.querySelector('.atlas-church-select').focus({preventScroll: true});
      });
    } else if (record.church) make('p', 'atlas-entry', record.church, body);
    else make('p', 'atlas-detail-note', 'Дела по селению. Название храма уточняется.', body);
    if (record.locationNote) make('p', 'atlas-detail-note', record.locationNote, body);
    const facts = make('dl', '', undefined, body);
    const fact = (label, value) => {
      if (!value) return;
      make('dt', '', label, facts);
      make('dd', '', value, facts);
    };
    fact('Другие названия', record.names.join(', '));
    fact('Волость по делам', record.volosts.join(', '));
    fact('Уезд по делам', record.counties.join(', '));
    if (record.directory) {
      const {district, parish, temple, members} = record.directory;
      fact('Приход в 1914 г.', [parish, district].filter(Boolean).join(' · '));
      fact('Посвящение', temple);
      if (members.length) {
        const places = make('details', '', undefined, body);
        make('summary', '', 'Селения прихода в 1914 г. (' + members.length + ')', places);
        make('p', 'atlas-detail-note', members.join(' · '), places);
        for (const {match} of parishMembers.get(record)) {
          if (!match) continue;
          const {plot, place} = match;
          linkedRecord(make('div', 'atlas-detail-links', undefined, body), plot.key,
            `${settlementName(place, true)} · участок № ${plot.num} «${plot.title}»`);
        }
      }
    }
    if (!record.xy && !record.locationNote) make('p', 'atlas-detail-note', 'Местоположение уточняется.', body);
    const archives = make('section', 'atlas-evidence', undefined, body);
    const title = record.church ? 'Метрические книги и другие дела' : 'Дела по селению';
    make('h4', '', title + ' (' + caseCount(record) + ')', archives);
    renderCases(record, archives);
    if (record.directory || record.location || record.sources.length) {
      const evidence = make('section', 'atlas-evidence', undefined, body);
      make('h4', '', 'Источники', evidence);
      const links = make('ul', 'atlas-evidence-list', undefined, evidence);
      if (record.directory) addLink(make('li', '', undefined, links), 'Справочная книга Томской епархии, 1914 · указатель', record.directory.url);
      const locationKey = record.location?.url || record.location?.sourceId;
      const isLocationSource = source => locationKey && (source.url || source.sourceId) === locationKey;
      for (const source of record.sources) {
        const item = make('li', '', undefined, links);
        if (source.text) make('p', '', source.text, item);
        const label = isLocationSource(source) ? source.label + ' и координаты селения' : source.label;
        addLink(item, label, source.url);
      }
      if (record.location && !record.sources.some(isLocationSource)) {
        addLink(make('li', '', undefined, links), record.location.label, record.location.url);
      }
    }
    pane.classList.add('atlas-parish-card');
    pane.hidden = false;
    pane.replaceChildren(body);
    pane.scrollTop = 0;
  }

  parishToggle.addEventListener('change', () => {
    parishPins.hidden = parishIndex.hidden = !parishToggle.checked;
    list.closest('.atlas-index').hidden = parishToggle.checked;
    $('.atlas-help').hidden = parishToggle.checked;
    if (parishToggle.checked) {
      pinned = hover = null;
      renderParishIndex();
    }
    else {
      selectedParish = null;
      show();
      queuePaint();
    }
    updateListState();
  });
  parishSearch.addEventListener('input', renderParishIndex);
  parishSearch.addEventListener('keydown', event => {
    if (event.key === 'Enter' && parishMatches.length) pickParish(parishMatches[0], true);
  });
  parishList.addEventListener('click', event => {
    const target = event.target.closest('[data-parish]');
    if (target) pickParish(parishRecords.get(target.dataset.parish), true);
  });

  function rangeIncludes(range, number) {
    if (!range) return false;
    return range.split(',').some(part => {
      const [from, to] = part.split('–').map(Number);
      return from <= number && number <= (to ?? from);
    });
  }

  const plotDescriptions = new Map(sorted.map(record => [record, normalize([
    record.title, record.entry, record.village,
    record.settlements?.flatMap(place => [...place.names, ...place.names.filter(name => name.includes('-'))
      .map(name => name.replaceAll('-', '')), place.location, place.volost]).join(' '),
    record.near, record.aliases, record.society, record.volost, record.county + ' уезд',
    record.groupMembers?.map(member => member.title).join(' '),
    ...(record.sourceSheets ?? [record.sheet]).map(sheet => data.sheetNames[sheet])
  ].join(' '))]));

  function matchesPlot(record, token, words) {
    if (!/^\d+$/.test(token)) return plotDescriptions.get(record).includes(token);
    // Номер в названии хутора может отличаться от номера карты и книги.
    const number = Number(token);
    const inTitle = title => title.match(/\d+/g)?.includes(String(number));
    const bookMatch = record.groupMembers
      ? record.groupMembers.some(member => Number(member.id) === number || inTitle(member.title))
      : rangeIncludes(record.id, number);
    return bookMatch || inTitle(record.title) ||
      (words.length && record.settlements?.some(place => place.names.some(name =>
        inTitle(name) && words.some(word => normalize(name).includes(word))))) ||
      (rangeIncludes(record.num, number) && !(record.num === '702–712' && number === 705)) ||
      record.mapAliases?.includes(String(number)) ||
      record.related?.some(item => Number(item.id) === number) ||
      record.earlyNumbers?.some(item => item.number === number);
  }

  function renderIndex() {
    const tokens = normalize(search.value.replaceAll('№', ' ')).split(/\s+/).filter(Boolean);
    const words = tokens.filter(token => !/^\d+$/.test(token));
    const available = view === 'krai' ? kraiRecords : sorted;
    matches = available.filter(record => tokens.every(token => matchesPlot(record, token, words)));
    matchIds = new Set(matches.map(record=>record.key));
    if (!matchIds.has(pinned)) pinned = null;
    if (!matchIds.has(hover)) hover = null;
    for (const [key,path] of paths) path.style.display = matchIds.has(key) ? '' : 'none';
    $('.atlas-count').value = tokens.length ? matches.length+' из '+available.length : String(available.length);
    const items = document.createDocumentFragment();
    for (const record of matches) {
      const button = make('button','atlas-row',undefined,items);
      button.type = 'button';
      button.dataset.pick = record.key;
      button.setAttribute('aria-pressed',String(record.key === pinned));
      make('span','atlas-row-name',record.title,button);
      make('span','atlas-row-num','№ '+record.num,button);
      const villages = record.settlements?.map(place => settlementName(place, true)).join(' · ');
      const sub = record.featured && record.entry ? record.entry :
        record.settlements?.length > 1 ? villages : record.village || villages || record.volost;
      const earlyMatch = record.earlyNumbers?.find(({number}) => tokens.includes(String(number)));
      const earlyLabel = earlyMatch && `№ ${earlyMatch.number} · ${data.earlyNumberSources[earlyMatch.source].label}`;
      make('span','atlas-row-alias',[sub,record.county ? record.county + ' уезд' : data.sheetNames[record.sheet],earlyLabel].filter(Boolean).join(' · '),button);
    }
    if (!matches.length) make('p','atlas-empty','Участки и селения не найдены.',items);
    list.replaceChildren(items);
    list.scrollTop = 0;
    show();
    queuePaint();
  }

  $('.atlas-skip-search').addEventListener('click', () => {
    (parishToggle.checked ? parishSearch : search).focus();
  });
  search.addEventListener('input',renderIndex);
  search.addEventListener('keydown',event=> {
    if (event.key === 'Enter' && matches.length) pick(matches[0].key, true);
  });
  list.addEventListener('click',event=>{
    const target = event.target.closest('[data-pick]');
    if (target) pick(target.dataset.pick, true);
  });
  root.querySelectorAll('[data-view]').forEach(button=>button.addEventListener('click',()=>selectView(button.dataset.view)));
  root.querySelectorAll('[data-zoom]').forEach(button=>button.addEventListener('click',()=>{
    zoom(camera.scale * (Number(button.dataset.zoom)>0 ? .71 : 1.41), width/2, height/2);
  }));

  function cursor(event) {
    const rect = map.getBoundingClientRect();
    return [event.clientX-rect.left,event.clientY-rect.top];
  }

  const fingers = new Map();
  const gesture = () => {
    const [a,b] = [...fingers.values()];
    return b ? [(a[0]+b[0])/2,(a[1]+b[1])/2,Math.hypot(a[0]-b[0],a[1]-b[1])] : [a[0], a[1], 0];
  };
  let dragged = false;
  let start;
  map.addEventListener('wheel',event=>{
    if (event.target.closest('a')) return;
    event.preventDefault();
    const [cx,cy] = cursor(event);
    const delta = Math.max(-250,Math.min(250,event.deltaY * (event.deltaMode===1?13:1)));
    zoom(camera.scale * Math.exp(delta*.0024),cx,cy);
  },{passive:false});
  map.addEventListener('pointerdown',event=>{
    if (event.button !== 0 || event.target.closest('.atlas-map-controls, .atlas-tile-status, a')) return;
    const point = cursor(event);
    if (!fingers.size) { dragged = false; start = point; }
    fingers.set(event.pointerId,point);
  });
  map.addEventListener('pointermove',event=>{
    if (fingers.has(event.pointerId)) {
      const [ox,oy,oldDistance] = gesture();
      const point = cursor(event);
      fingers.set(event.pointerId,point);
      if (fingers.size === 1 && !dragged && Math.hypot(point[0]-start[0],point[1]-start[1]) < 4) return;
      const [nx,ny,newDistance] = gesture();
      if (!dragged) { dragged = true; setHover(null); }
      if (!map.hasPointerCapture(event.pointerId)) map.setPointerCapture(event.pointerId);
      map.classList.add('is-dragging');
      const factor = oldDistance>2 && newDistance>2 ? oldDistance/newDistance : 1;
      zoom(camera.scale*factor,ox,oy,nx,ny);
      return;
    }
    if (event.pointerType !== 'touch' && !dragged) {
      setHover(event.target.closest('[data-plot]')?.dataset.plot);
    }
  });
  function finishPointer(event) {
    fingers.delete(event.pointerId);
    if (!fingers.size) map.classList.remove('is-dragging');
    if (dragged && !fingers.size) setTimeout(()=>{if (!fingers.size) dragged=false;},0);
  }
  window.addEventListener('pointerup',finishPointer);
  window.addEventListener('pointercancel',finishPointer);
  map.addEventListener('pointerleave',()=> { if (!fingers.size) setHover(null); });
  map.addEventListener('pointerover',event=>{
    if (event.pointerType!=='touch' && !fingers.size && !dragged) {
      setHover(event.target.closest('[data-plot]')?.dataset.plot);
    }
  });
  map.addEventListener('click',event=>{
    if (dragged || event.target.closest('a, .atlas-map-controls, .atlas-tile-status')) return;
    const parishTarget = event.target.closest('[data-parish]');
    if (parishTarget) {
      pickParish(parishRecords.get(parishTarget.dataset.parish));
      return;
    }
    const target = event.target.closest('[data-plot]');
    if (target) pick(target.dataset.plot);
    else if (pinned || selectedParish) {
      pinned = hover = null;
      selectedParish = null;
      show();
      updateListState();
    }
  });
  root.addEventListener('keydown',event=>{
    if (event.key === 'Escape' && (pinned || hover || selectedParish)) {
      pinned = hover = null;
      selectedParish = null;
      show();
      updateListState();
    }
  });
  const resize = new ResizeObserver(sizeMap);
  resize.observe(map);
  renderIndex();
  sizeMap();
  // Старые ссылки на посёлок открывают сведения в карточке участка.
  function openPlotLink() {
    let key;
    try { key = decodeURIComponent(location.hash.slice(1)); } catch { return; }
    openPlot(key === 'place-adzhamovka' ? 'V2-500' : key);
  }
  window.addEventListener('hashchange', openPlotLink);
  openPlotLink();
})();

