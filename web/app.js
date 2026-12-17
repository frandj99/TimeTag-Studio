// TimeTag Studio Frontend Controller (FFmpeg Audio Converter, Custom Genres, Standard Genre Autocomplete, Visual Linked Pairs, Drag & Drop)
let loadedTracks = [];
let selectedTrackIndices = [];
let radioFile = null;
let extendedFiles = [];
let currentCoverB64 = null;
let currentPlayingCoverB64 = null;
let currentPlayingFilepath = null;
let currentSpekTrack = null;
let currentWaveformPeaks = [];
let currentPlayerTheme = null;
let copiedTags = null;
let draggedTableTracks = [];
let inlineEditTimer = null;
let lastCellClick = { trackIndex: -1, colId: null, time: 0 };
let lastSelectedAnchorIndex = 0;
let undoStack = [];
let redoStack = [];
let panelDirtyFields = new Set();

function isSaveNeeded() {
    return (panelDirtyFields && panelDirtyFields.size > 0) || currentCoverB64 !== null;
}

function updateSaveButtonUI() {
    const btn = document.getElementById('btnSaveTags');
    if (!btn) return;
    const dirty = isSaveNeeded();
    if (dirty) {
        btn.classList.remove('btn-save-clean');
        btn.classList.add('btn-save-dirty');
        btn.title = "Save tags & artwork to selected tracks (Ctrl+S) - Unsaved changes!";
    } else {
        btn.classList.remove('btn-save-dirty');
        btn.classList.add('btn-save-clean');
        btn.title = "Save tags to selected tracks (Ctrl+S)";
    }
}

function markPanelDirty(field) {
    if (field) {
        panelDirtyFields.add(field);
    }
    updateSaveButtonUI();
}

function normFilepath(p) {
    return String(p || '').replace(/\\/g, '/').toLowerCase();
}

let appConfig = {
    flac_path: "",
    wav_path: "",
    move_flac_enabled: true,
    move_wav_enabled: true,
    auto_extended_comment: true,
    optimize_artwork_on_save: true,
    rename_pattern: "artist_title",
    custom_genres: [
        { name: "Hard Techno", code: "HardTechno", icon: "fa-radiation", color: "chip-red" },
        { name: "Hardstyle", code: "HardStyle", icon: "fa-skull-crossbones", color: "chip-orange" },
        { name: "Drum & Bass", code: "DnB", icon: "fa-drum", color: "chip-violet" }
    ]
};

// Table Column Definitions & Configuration (Resizable, Editable, Configurable & Sortable)
const DEFAULT_COLUMNS = [
    { id: 'cover', label: 'Cover', width: 48, minWidth: 42, visible: true, resizable: false, align: 'center', editable: false },
    { id: 'filename', label: 'Filename', width: 220, minWidth: 110, visible: true, resizable: true, align: 'left', editable: true, field: 'filename' },
    { id: 'title', label: 'Title', width: 180, minWidth: 90, visible: true, resizable: true, align: 'left', editable: true, field: 'title' },
    { id: 'artist', label: 'Artist', width: 160, minWidth: 90, visible: true, resizable: true, align: 'left', editable: true, field: 'artist' },
    { id: 'album_artist', label: 'Album Artist', width: 140, minWidth: 80, visible: false, resizable: true, align: 'left', editable: true, field: 'album_artist' },
    { id: 'album', label: 'Album', width: 150, minWidth: 80, visible: true, resizable: true, align: 'left', editable: true, field: 'album' },
    { id: 'genre', label: 'Genre', width: 130, minWidth: 75, visible: true, resizable: true, align: 'left', editable: true, field: 'genre' },
    { id: 'comment', label: 'Comment', width: 140, minWidth: 75, visible: true, resizable: true, align: 'left', editable: true, field: 'comment' },
    { id: 'track', label: 'Track #', width: 55, minWidth: 45, visible: true, resizable: true, align: 'center', editable: true, field: 'track' },
    { id: 'year', label: 'Year', width: 55, minWidth: 45, visible: true, resizable: true, align: 'center', editable: true, field: 'year' },
    { id: 'bitrate', label: 'Bitrate', width: 85, minWidth: 65, visible: true, resizable: true, align: 'center', editable: false, field: 'bitrate' },
    { id: 'duration', label: 'Duration', width: 70, minWidth: 55, visible: true, resizable: true, align: 'center', editable: false, field: 'duration' },
    { id: 'format', label: 'Format', width: 70, minWidth: 55, visible: true, resizable: true, align: 'center', editable: false, field: 'format' },
    { id: 'filepath', label: 'File Path', width: 260, minWidth: 100, visible: false, resizable: true, align: 'left', editable: false, field: 'filepath' }
];

let tableColumns = [];
let currentSortCol = null;
let currentSortDir = 'asc';
let draggedHeaderColId = null;
let isDraggingHeaderCol = false;
let isResizingCol = false;
let draggedListColId = null;

function applyLoadedColumnsConfig(parsed) {
    if (!Array.isArray(parsed) || parsed.length === 0) return false;
    const loaded = [];
    parsed.forEach(p => {
        const def = DEFAULT_COLUMNS.find(d => d.id === p.id);
        if (def) {
            loaded.push({
                ...def,
                width: Math.max(def.minWidth, p.width || def.width),
                visible: typeof p.visible === 'boolean' ? p.visible : def.visible,
                editable: def.editable
            });
        }
    });
    DEFAULT_COLUMNS.forEach(def => {
        if (!loaded.some(c => c.id === def.id)) {
            loaded.push({ ...def });
        }
    });
    tableColumns = loaded;
    return true;
}

function initColumnsConfig() {
    try {
        const saved = localStorage.getItem('timetag_table_columns_v3');
        if (saved) {
            const parsed = JSON.parse(saved);
            if (applyLoadedColumnsConfig(parsed)) return;
        }
    } catch (e) {
        console.error('Error loading columns config:', e);
    }
    tableColumns = DEFAULT_COLUMNS.map(c => ({ ...c }));
}

let _saveColumnsDebounceTimer = null;
function saveColumnsConfig() {
    try {
        const config = tableColumns.map(c => ({ id: c.id, width: c.width, visible: c.visible }));
        localStorage.setItem('timetag_table_columns_v3', JSON.stringify(config));

        clearTimeout(_saveColumnsDebounceTimer);
        _saveColumnsDebounceTimer = setTimeout(() => {
            fetch('/api/settings', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ table_columns: config })
            }).catch(e => console.warn('Could not persist columns config to settings:', e));
        }, 300);
    } catch (e) {
        console.error('Error saving columns config:', e);
    }
}

function reorderTableColumns(sourceId, targetId, insertAfter = false) {
    if (!sourceId || !targetId || sourceId === targetId) return;
    const sourceIdx = tableColumns.findIndex(c => c.id === sourceId);
    const targetIdx = tableColumns.findIndex(c => c.id === targetId);
    if (sourceIdx === -1 || targetIdx === -1) return;

    const [movedCol] = tableColumns.splice(sourceIdx, 1);
    let newTargetIdx = tableColumns.findIndex(c => c.id === targetId);
    if (insertAfter) {
        newTargetIdx += 1;
    }
    tableColumns.splice(newTargetIdx, 0, movedCol);

    saveColumnsConfig();
    renderTableHeader();
    renderTable();
    renderColumnCheckboxes();
    updateStatus(`Reordered column: "${movedCol.label}"`);
}

function moveColumnByOffset(colId, offset) {
    const idx = tableColumns.findIndex(c => c.id === colId);
    if (idx === -1) return;
    const newIdx = idx + offset;
    if (newIdx < 0 || newIdx >= tableColumns.length) return;

    const [movedCol] = tableColumns.splice(idx, 1);
    tableColumns.splice(newIdx, 0, movedCol);

    saveColumnsConfig();
    renderTableHeader();
    renderTable();
    renderColumnCheckboxes();
    updateStatus(`Moved column "${movedCol.label}"`);
}

function renderColumnCheckboxes() {
    const list = document.getElementById('columnCheckboxesList');
    if (!list) return;
    list.innerHTML = '';

    tableColumns.forEach((col, idx) => {
        const row = document.createElement('div');
        row.className = 'col-chooser-item flex items-center justify-between px-2 py-1.5 rounded hover:bg-slate-800/80 text-slate-200 transition-colors group select-none border border-transparent';
        row.setAttribute('data-col-id', col.id);
        row.draggable = true;

        // Left box: Grip + Checkbox + Label
        const leftBox = document.createElement('div');
        leftBox.className = 'flex items-center gap-1.5 min-w-0 flex-1';

        const gripIcon = document.createElement('i');
        gripIcon.className = 'fa-solid fa-grip-vertical text-slate-500 hover:text-slate-300 cursor-grab text-[11px] px-0.5';
        gripIcon.title = 'Drag to reorder';

        const label = document.createElement('label');
        label.className = 'flex items-center gap-2 cursor-pointer truncate flex-1 py-0.5';

        const chk = document.createElement('input');
        chk.type = 'checkbox';
        chk.className = 'rounded bg-slate-800 border-slate-700 text-blue-500 focus:ring-0 focus:ring-offset-0 cursor-pointer shrink-0';
        chk.checked = col.visible;
        if (col.id === 'filename') {
            chk.disabled = true;
            chk.title = 'Filename column is required';
        }

        chk.onchange = (e) => {
            e.stopPropagation();
            col.visible = chk.checked;
            saveColumnsConfig();
            renderTableHeader();
            renderTable();
            renderColumnCheckboxes();
        };

        const labelText = document.createElement('span');
        labelText.className = `text-xs truncate ${col.visible ? 'text-blue-300 font-semibold' : 'text-slate-400'}`;
        labelText.innerText = col.label;

        label.appendChild(chk);
        label.appendChild(labelText);

        leftBox.appendChild(gripIcon);
        leftBox.appendChild(label);

        // Right box: Up / Down order buttons
        const btnBox = document.createElement('div');
        btnBox.className = 'flex items-center gap-0.5 shrink-0 opacity-70 group-hover:opacity-100 transition-opacity ml-1';

        const btnUp = document.createElement('button');
        btnUp.type = 'button';
        btnUp.className = 'btn-col-order px-1.5 py-0.5 rounded text-slate-400 hover:text-white hover:bg-slate-700/80 disabled:opacity-20 disabled:pointer-events-none transition-colors';
        btnUp.title = 'Move column left / up';
        btnUp.innerHTML = '<i class="fa-solid fa-chevron-up text-[10px]"></i>';
        if (idx === 0) btnUp.disabled = true;
        btnUp.onclick = (e) => {
            e.stopPropagation();
            moveColumnByOffset(col.id, -1);
        };

        const btnDown = document.createElement('button');
        btnDown.type = 'button';
        btnDown.className = 'btn-col-order px-1.5 py-0.5 rounded text-slate-400 hover:text-white hover:bg-slate-700/80 disabled:opacity-20 disabled:pointer-events-none transition-colors';
        btnDown.title = 'Move column right / down';
        btnDown.innerHTML = '<i class="fa-solid fa-chevron-down text-[10px]"></i>';
        if (idx === tableColumns.length - 1) btnDown.disabled = true;
        btnDown.onclick = (e) => {
            e.stopPropagation();
            moveColumnByOffset(col.id, 1);
        };

        btnBox.appendChild(btnUp);
        btnBox.appendChild(btnDown);

        row.appendChild(leftBox);
        row.appendChild(btnBox);

        // Drag & drop within column chooser list
        row.addEventListener('dragstart', (e) => {
            draggedListColId = col.id;
            e.dataTransfer.setData('text/plain', col.id);
            e.dataTransfer.effectAllowed = 'move';
            row.classList.add('opacity-40');
        });

        row.addEventListener('dragend', () => {
            row.classList.remove('opacity-40');
            draggedListColId = null;
            list.querySelectorAll('.col-chooser-item').forEach(el => {
                el.classList.remove('item-drag-over-top', 'item-drag-over-bottom');
            });
        });

        row.addEventListener('dragover', (e) => {
            if (!draggedListColId || draggedListColId === col.id) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            const rect = row.getBoundingClientRect();
            const isAfter = (e.clientY - rect.top) > (rect.height / 2);
            row.classList.toggle('item-drag-over-top', !isAfter);
            row.classList.toggle('item-drag-over-bottom', isAfter);
        });

        row.addEventListener('dragleave', (e) => {
            if (!row.contains(e.relatedTarget)) {
                row.classList.remove('item-drag-over-top', 'item-drag-over-bottom');
            }
        });

        row.addEventListener('drop', (e) => {
            e.preventDefault();
            e.stopPropagation();
            row.classList.remove('item-drag-over-top', 'item-drag-over-bottom');
            const sourceId = draggedListColId || e.dataTransfer.getData('text/plain');
            if (!sourceId || sourceId === col.id) return;
            const rect = row.getBoundingClientRect();
            const isAfter = (e.clientY - rect.top) > (rect.height / 2);
            reorderTableColumns(sourceId, col.id, isAfter);
        });

        list.appendChild(row);
    });
}

function parseDurationSeconds(durStr) {
    if (!durStr || durStr === '-') return 0;
    const parts = durStr.split(':').map(Number);
    if (parts.length === 2) return (parts[0] * 60) + (parts[1] || 0);
    if (parts.length === 3) return (parts[0] * 3600) + (parts[1] * 60) + (parts[2] || 0);
    return 0;
}

function sortLoadedTracks(colId, dir) {
    if (!colId || loadedTracks.length === 0) return;

    // Track active selected filepaths to restore selection after sort
    const selectedPaths = selectedTrackIndices.map(i => loadedTracks[i]?.filepath).filter(Boolean);

    loadedTracks.sort((a, b) => {
        let valA = '';
        let valB = '';

        if (colId === 'cover') {
            valA = a.cover_b64 ? 1 : 0;
            valB = b.cover_b64 ? 1 : 0;
            return dir === 'asc' ? valB - valA : valA - valB;
        } else if (colId === 'track') {
            const numA = parseInt(String(a.track || '').split('/')[0]) || 0;
            const numB = parseInt(String(b.track || '').split('/')[0]) || 0;
            return dir === 'asc' ? numA - numB : numB - numA;
        } else if (colId === 'year') {
            const numA = parseInt(a.year) || 0;
            const numB = parseInt(b.year) || 0;
            return dir === 'asc' ? numA - numB : numB - numA;
        } else if (colId === 'bitrate') {
            const numA = parseInt(String(a.bitrate || '').replace(/[^\d]/g, '')) || 0;
            const numB = parseInt(String(b.bitrate || '').replace(/[^\d]/g, '')) || 0;
            return dir === 'asc' ? numA - numB : numB - numA;
        } else if (colId === 'duration') {
            const secA = parseDurationSeconds(a.duration);
            const secB = parseDurationSeconds(b.duration);
            return dir === 'asc' ? secA - secB : secB - secA;
        } else if (colId === 'artist') {
            valA = a.artist_disp || (Array.isArray(a.artist) ? a.artist.join(', ') : a.artist) || '';
            valB = b.artist_disp || (Array.isArray(b.artist) ? b.artist.join(', ') : b.artist) || '';
        } else if (colId === 'album_artist') {
            valA = a.album_artist_disp || (Array.isArray(a.album_artist) ? a.album_artist.join(', ') : a.album_artist) || '';
            valB = b.album_artist_disp || (Array.isArray(b.album_artist) ? b.album_artist.join(', ') : b.album_artist) || '';
        } else if (colId === 'genre') {
            valA = a.genre_disp || (Array.isArray(a.genre) ? a.genre.join(', ') : a.genre) || '';
            valB = b.genre_disp || (Array.isArray(b.genre) ? b.genre.join(', ') : b.genre) || '';
        } else {
            valA = String(a[colId] || '');
            valB = String(b[colId] || '');
        }

        const comp = valA.localeCompare(valB, undefined, { numeric: true, sensitivity: 'base' });
        return dir === 'asc' ? comp : -comp;
    });

    selectedTrackIndices = selectedPaths.map(p => loadedTracks.findIndex(t => t.filepath === p)).filter(i => i !== -1);
}

function renderTableHeader() {
    const headerRow = document.getElementById('trackTableHeadRow');
    if (!headerRow) return;
    headerRow.innerHTML = '';

    const visibleCols = tableColumns.filter(c => c.visible);

    visibleCols.forEach((col, colIdx) => {
        const th = document.createElement('th');
        th.className = `p-2 font-semibold text-slate-300 select-none relative group sortable-th ${col.align === 'center' ? 'text-center' : col.align === 'right' ? 'text-right' : 'text-left'}`;
        th.style.width = `${col.width}px`;
        th.style.minWidth = `${col.minWidth}px`;
        th.setAttribute('data-col-id', col.id);
        th.title = `Click to sort by ${col.label} • Drag to reorder column`;
        th.draggable = true;

        const titleSpan = document.createElement('span');
        titleSpan.className = 'inline-flex items-center gap-1 truncate pointer-events-none';
        titleSpan.innerText = col.label;

        if (currentSortCol === col.id) {
            const sortIcon = document.createElement('span');
            sortIcon.className = 'th-sort-indicator';
            sortIcon.innerHTML = currentSortDir === 'asc' ? '▲' : '▼';
            titleSpan.appendChild(sortIcon);
        }

        th.appendChild(titleSpan);

        // Sorting Header Click Listener
        th.onclick = (e) => {
            if (e.target.closest('.col-resizer') || isResizingCol) return;
            if (isDraggingHeaderCol) {
                isDraggingHeaderCol = false;
                return;
            }
            if (currentSortCol === col.id) {
                currentSortDir = currentSortDir === 'asc' ? 'desc' : 'asc';
            } else {
                currentSortCol = col.id;
                currentSortDir = 'asc';
            }
            sortLoadedTracks(currentSortCol, currentSortDir);
            if (selectedTrackIndices.length > 0) {
                lastSelectedAnchorIndex = selectedTrackIndices[0];
                populateTagPanel(loadedTracks[selectedTrackIndices[0]], selectedTrackIndices);
            }
            renderTableHeader();
            renderTable();
            updateStatus(`Sorted tracks by ${col.label} (${currentSortDir.toUpperCase()})`);
        };

        // Header Drag-and-Drop Reordering
        th.addEventListener('dragstart', (e) => {
            if (isResizingCol || e.target.closest('.col-resizer')) {
                e.preventDefault();
                return false;
            }
            draggedHeaderColId = col.id;
            isDraggingHeaderCol = true;
            e.dataTransfer.setData('text/plain', col.id);
            e.dataTransfer.effectAllowed = 'move';
            th.classList.add('th-dragging');
        });

        th.addEventListener('dragover', (e) => {
            if (!draggedHeaderColId || draggedHeaderColId === col.id) return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = 'move';
            const rect = th.getBoundingClientRect();
            const isAfter = (e.clientX - rect.left) > (rect.width / 2);
            th.classList.toggle('th-drag-over-left', !isAfter);
            th.classList.toggle('th-drag-over-right', isAfter);
        });

        th.addEventListener('dragleave', (e) => {
            if (!th.contains(e.relatedTarget)) {
                th.classList.remove('th-drag-over-left', 'th-drag-over-right');
            }
        });

        th.addEventListener('drop', (e) => {
            e.preventDefault();
            e.stopPropagation();
            th.classList.remove('th-drag-over-left', 'th-drag-over-right');
            const sourceId = draggedHeaderColId || e.dataTransfer.getData('text/plain');
            if (!sourceId || sourceId === col.id) return;
            const rect = th.getBoundingClientRect();
            const isAfter = (e.clientX - rect.left) > (rect.width / 2);
            reorderTableColumns(sourceId, col.id, isAfter);
        });

        th.addEventListener('dragend', () => {
            th.classList.remove('th-dragging');
            document.querySelectorAll('.sortable-th').forEach(el => {
                el.classList.remove('th-drag-over-left', 'th-drag-over-right', 'th-dragging');
            });
            draggedHeaderColId = null;
            setTimeout(() => {
                isDraggingHeaderCol = false;
            }, 80);
        });

        if (col.resizable) {
            const resizer = document.createElement('div');
            resizer.className = 'col-resizer';
            resizer.title = 'Drag to resize column';

            resizer.addEventListener('click', (e) => e.stopPropagation());

            resizer.addEventListener('mousedown', (e) => {
                e.preventDefault();
                e.stopPropagation();
                isResizingCol = true;

                const startX = e.clientX;
                const startWidth = col.width;
                resizer.classList.add('resizing');
                document.body.style.cursor = 'col-resize';
                document.body.style.userSelect = 'none';

                const onMouseMove = (moveEvent) => {
                    const deltaX = moveEvent.clientX - startX;
                    const newWidth = Math.max(col.minWidth, startWidth + deltaX);
                    col.width = newWidth;
                    th.style.width = `${newWidth}px`;
                    th.style.minWidth = `${newWidth}px`;

                    // Live update all cells in this column
                    const tbody = document.getElementById('trackTableBody');
                    if (tbody) {
                        const rows = tbody.querySelectorAll('tr:not(.empty-row)');
                        rows.forEach(r => {
                            if (r.children[colIdx]) {
                                r.children[colIdx].style.width = `${newWidth}px`;
                                r.children[colIdx].style.minWidth = `${newWidth}px`;
                            }
                        });
                    }
                };

                const onMouseUp = () => {
                    resizer.classList.remove('resizing');
                    document.body.style.cursor = '';
                    document.body.style.userSelect = '';
                    document.removeEventListener('mousemove', onMouseMove);
                    document.removeEventListener('mouseup', onMouseUp);
                    setTimeout(() => {
                        isResizingCol = false;
                    }, 50);
                    saveColumnsConfig();
                    renderTable();
                };

                document.addEventListener('mousemove', onMouseMove);
                document.addEventListener('mouseup', onMouseUp);
            });

            th.appendChild(resizer);
        }

        headerRow.appendChild(th);
    });
}

// Base 35 TagGenre Definitions
const BASE_GENRES_CATALOG = [
    { name: "Alternative - Indie", code: "AlternativeIndie", icon: "fa-guitar", color: "chip-amber" },
    { name: "Balli di Gruppo", code: "BalliGruppo", icon: "fa-people-group", color: "chip-yellow" },
    { name: "Big Room", code: "BigRoom", icon: "fa-bolt", color: "chip-orange" },
    { name: "Bootleg", code: "Bootleg", icon: "fa-skull-crossbones", color: "chip-red" },
    { name: "BootMash", code: "BootMash", icon: "fa-bolt", color: "chip-fuchsia" },
    { name: "Bounce", code: "Bounce", icon: "fa-arrow-trend-up", color: "chip-emerald" },
    { name: "Chill", code: "Chill", icon: "fa-couch", color: "chip-teal" },
    { name: "Dance", code: "Dance", icon: "fa-compact-disc", color: "chip-cyan" },
    { name: "Discover Weekly", code: "DiscoverWeekly", icon: "fa-calendar-week", color: "chip-purple" },
    { name: "Dubstep", code: "Dubstep", icon: "fa-wave-square", color: "chip-violet" },
    { name: "Electro", code: "Electro", icon: "fa-plug-circle-bolt", color: "chip-yellow" },
    { name: "Electro House", code: "ElectroHouse", icon: "fa-bolt-lightning", color: "chip-indigo" },
    { name: "Essential", code: "Essential", icon: "fa-star", color: "chip-amber" },
    { name: "Future House", code: "FutureHouse", icon: "fa-rocket", color: "chip-blue" },
    { name: "Future Rave", code: "FutureRave", icon: "fa-fire-flame-curved", color: "chip-pink" },
    { name: "Hi-NRG", code: "HiNRG", icon: "fa-battery-full", color: "chip-rose" },
    { name: "House", code: "House", icon: "fa-house-chimney", color: "chip-sky" },
    { name: "Ignoranza", code: "Ignoranza", icon: "fa-face-laugh-squint", color: "chip-red" },
    { name: "Italian", code: "Italian", icon: "fa-pizza-slice", color: "chip-green" },
    { name: "Italian Trap", code: "ItalianTrap", icon: "fa-microphone-lines", color: "chip-lime" },
    { name: "Mainstream", code: "Mainstream", icon: "fa-chart-line", color: "chip-blue" },
    { name: "Mashup", code: "Mashup", icon: "fa-shuffle", color: "chip-fuchsia" },
    { name: "Minimal", code: "Minimal", icon: "fa-sliders", color: "chip-slate" },
    { name: "Monstercat", code: "Monstercat", icon: "fa-cat", color: "chip-cyan" },
    { name: "NCS", code: "NCS", icon: "fa-circle-play", color: "chip-emerald" },
    { name: "OST", code: "OST", icon: "fa-film", color: "chip-orange" },
    { name: "Pop", code: "Pop", icon: "fa-heart", color: "chip-pink" },
    { name: "Pre", code: "Pre", icon: "fa-forward-step", color: "chip-indigo" },
    { name: "Rap - HipHop", code: "Rap-HipHop", icon: "fa-headphones", color: "chip-yellow" },
    { name: "Reggaeton", code: "Reggaeton", icon: "fa-fire", color: "chip-orange" },
    { name: "Remix+", code: "Remix+", icon: "fa-rotate", color: "chip-lime" },
    { name: "Remix", code: "Remix", icon: "fa-rotate", color: "chip-lime" },
    { name: "Revival", code: "Revival", icon: "fa-clock-rotate-left", color: "chip-amber" },
    { name: "Rock", code: "Rock", icon: "fa-hand-back-fist", color: "chip-rose" },
    { name: "Slap House", code: "SlapHouse", icon: "fa-hand-sparkles", color: "chip-purple" },
    { name: "Techno", code: "Techno", icon: "fa-gear", color: "chip-rose" },
    { name: "Trash", code: "Trash", icon: "fa-dumpster-fire", color: "chip-red" },
    { name: "Tropical", code: "Tropical", icon: "fa-sun", color: "chip-teal" }
];

// Returns combined list of Base + Custom Genre Badges
function getAllGenresCatalog() {
    const customs = appConfig.custom_genres || [];
    const combined = [...BASE_GENRES_CATALOG];
    customs.forEach(c => {
        if (!combined.some(b => b.code.toLowerCase() === c.code.toLowerCase())) {
            combined.push(c);
        }
    });
    return combined;
}

// Extended Tags Dialog State
let extCurrentTrackIndex = -1;
let extCurrentMetadata = null;
let extSelectedTagIndex = -1;
let extEditingTagIndex = -1;
let extCoverB64 = null;
let extDeleteCover = false;

document.addEventListener('DOMContentLoaded', () => {
    initUI();
    loadSettings();
    setupEventListeners();
    setupKeyboardShortcuts();
    setupDragAndDrop();
    setupContextMenu();
    setupCoverContextMenu();
    setupAppleMusicModal();
    setupExtendedTagsModal();
    setupCommentGenreAssistant();
    setupSettingsModal();
    setupMircoEasterEgg();
    setupUpdateChecker();
    initWaveformCanvas();
});

function initUI() {
    initColumnsConfig();
    renderTableHeader();
    renderColumnCheckboxes();
    addArtistLine("");
    addAlbumArtistLine("");
    addGenreLine("");
    renderAllGenreChips();
    checkInitialCliFiles();
}

function checkInitialCliFiles() {
    fetch('/api/initial_files')
        .then(r => r.json())
        .then(res => {
            if (res.files && res.files.length > 0) {
                requestLoadTracks(res.files, true);
            }
        })
        .catch(err => console.error('Error fetching initial CLI files:', err));
}

// Render all genre chips (Base + Custom)
function renderAllGenreChips(filterText = "") {
    const container = document.getElementById('allGenreChipsContainer');
    if (!container) return;
    container.innerHTML = '';

    const catalog = getAllGenresCatalog();
    const filter = filterText.trim().toLowerCase();

    const countBadge = document.getElementById('genreCatalogCount');
    if (countBadge) {
        countBadge.textContent = `(${catalog.length})`;
    }

    catalog.forEach(g => {
        const name = g.name || g.code;
        if (filter && !name.toLowerCase().includes(filter) && !g.code.toLowerCase().includes(filter)) {
            return;
        }

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `genre-badge-chip ${g.color || 'chip-blue'}`;
        btn.setAttribute('data-genre', g.code);
        btn.title = `${name} (${g.code}) - Click to toggle`;
        btn.innerHTML = `<i class="fa-solid ${g.icon || 'fa-music'} text-xs"></i> <span>${g.code}</span>`;

        btn.onclick = () => {
            toggleGenreInComment(g.code);
        };

        container.appendChild(btn);
    });

    updateCommentUIState();
}

function setupKeyboardShortcuts() {
    document.addEventListener('keydown', (e) => {
        const isInput = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName);

        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
            e.preventDefault();
            saveManualTags();
            return;
        }

        if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
            e.preventDefault();
            executeSmartFix('all');
            return;
        }

        if (e.altKey && e.key.toLowerCase() === 't') {
            e.preventDefault();
            if (selectedTrackIndices.length > 0) {
                openExtendedTagsModal(selectedTrackIndices[0]);
            }
            return;
        }

        if (e.key === 'Escape') {
            closeAllModals();
            hideContextMenu();
            hideCoverContextMenu();
            return;
        }

        // Extended Tags Modal Keyboard Handler
        const extModal = document.getElementById('extendedTagsModal');
        const isExtModalOpen = extModal && !extModal.classList.contains('hidden');
        const extEditSubModal = document.getElementById('extEditTagModal');
        const isExtEditSubModalOpen = extEditSubModal && !extEditSubModal.classList.contains('hidden');

        if (isExtModalOpen) {
            if (!isInput && !isExtEditSubModalOpen) {
                // Delete / Canc key: Remove selected tag field
                if (e.key === 'Delete' || e.key === 'Del' || e.code === 'Delete') {
                    e.preventDefault();
                    if (extSelectedTagIndex >= 0) {
                        deleteSelectedExtTag();
                    }
                    return;
                }
                // Arrow navigation up/down in metadata table
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                    if (extCurrentMetadata && extCurrentMetadata.tags && extCurrentMetadata.tags.length > 0) {
                        e.preventDefault();
                        if (e.key === 'ArrowDown') {
                            extSelectedTagIndex = Math.min(extCurrentMetadata.tags.length - 1, extSelectedTagIndex + 1);
                        } else {
                            extSelectedTagIndex = Math.max(0, extSelectedTagIndex - 1);
                        }
                        renderExtMetaTable();
                        const selRow = document.querySelector('#extMetaTableBody tr.selected');
                        if (selRow) selRow.scrollIntoView({ block: 'nearest' });
                        return;
                    }
                }
                // Enter: Edit selected tag field
                if (e.key === 'Enter') {
                    if (extSelectedTagIndex >= 0) {
                        e.preventDefault();
                        openExtTagEditModal(extSelectedTagIndex);
                        return;
                    }
                }
                // Insert: Add new tag field
                if (e.key === 'Insert') {
                    e.preventDefault();
                    openExtTagEditModal(-1);
                    return;
                }
            }
            // Do not execute main table shortcuts when extended tags modal is open
            return;
        }

        if (!isInput) {
            // Ctrl+A: Select All Tracks in table
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
                e.preventDefault();
                if (loadedTracks.length > 0) {
                    selectedTrackIndices = loadedTracks.map((_, i) => i);
                    lastSelectedAnchorIndex = 0;
                    renderTable();
                    populateTagPanel(loadedTracks[0], selectedTrackIndices);
                    updateStatus(`📋 Selected all ${loadedTracks.length} track(s)`);
                }
                return;
            }

            // Ctrl+Z: Undo
            if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
                e.preventDefault();
                executeUndo();
                return;
            }

            // Ctrl+Y or Ctrl+Shift+Z: Redo
            if (((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') ||
                ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'z')) {
                e.preventDefault();
                executeRedo();
                return;
            }

            if (e.key === 'F2') {
                e.preventDefault();
                if (selectedTrackIndices.length === 1) {
                    startEditingSelectedTrack(selectedTrackIndices[0], 'filename');
                } else if (selectedTrackIndices.length > 1) {
                    executeRenameFiles();
                }
                return;
            }
            if (e.key === 'Delete' || e.key === 'Backspace') {
                if (selectedTrackIndices.length > 0) {
                    e.preventDefault();
                    removeSelectedTracks();
                }
            } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
                if (selectedTrackIndices.length > 0) {
                    e.preventDefault();
                    copySelectedTags();
                }
            } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
                if (selectedTrackIndices.length > 0 && copiedTags) {
                    e.preventDefault();
                    pasteCopiedTags();
                }
            }
            // Arrow keys: Navigation & Shift+Arrow range selection
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                if (loadedTracks.length > 0) {
                    e.preventDefault();
                    const currentIdx = selectedTrackIndices.length > 0 ? selectedTrackIndices[selectedTrackIndices.length - 1] : 0;
                    const nextIdx = e.key === 'ArrowDown'
                        ? Math.min(loadedTracks.length - 1, currentIdx + 1)
                        : Math.max(0, currentIdx - 1);

                    if (e.shiftKey) {
                        const start = Math.min(lastSelectedAnchorIndex, nextIdx);
                        const end = Math.max(lastSelectedAnchorIndex, nextIdx);
                        selectedTrackIndices = [];
                        for (let i = start; i <= end; i++) selectedTrackIndices.push(i);
                    } else {
                        selectedTrackIndices = [nextIdx];
                        lastSelectedAnchorIndex = nextIdx;
                    }
                    renderTable();
                    populateTagPanel(loadedTracks[selectedTrackIndices[0]], selectedTrackIndices);
                    const rows = document.querySelectorAll('#trackTableBody tr:not(.empty-row)');
                    if (rows[nextIdx]) {
                        rows[nextIdx].scrollIntoView({ block: 'nearest' });
                    }
                }
                return;
            }
        }
    });
}

// =========================================================================
// UNDO / REDO ENGINE (TRACK SNAPSHOTS & HISTORY)
// =========================================================================
function createTracksSnapshot(indices) {
    if (!indices || !Array.isArray(indices)) return [];
    return indices.map(idx => {
        const t = loadedTracks[idx];
        if (!t) return null;
        return {
            index: idx,
            filepath: t.filepath,
            filename: t.filename,
            title: t.title,
            artist: Array.isArray(t.artist) ? [...t.artist] : (t.artist || []),
            artist_disp: t.artist_disp,
            album_artist: Array.isArray(t.album_artist) ? [...t.album_artist] : (t.album_artist || []),
            album_artist_disp: t.album_artist_disp,
            album: t.album,
            genre: Array.isArray(t.genre) ? [...t.genre] : (t.genre || []),
            genre_disp: t.genre_disp,
            year: t.year,
            track: t.track,
            comment: t.comment,
            cover_b64: t.cover_b64
        };
    }).filter(Boolean);
}

function pushUndoAction(description, beforeSnapshot, afterSnapshot) {
    if (!beforeSnapshot || beforeSnapshot.length === 0) return;
    undoStack.push({
        description,
        before: beforeSnapshot,
        after: afterSnapshot
    });
    if (undoStack.length > 50) {
        undoStack.shift();
    }
    redoStack = [];
    updateUndoRedoUI();
}

function updateUndoRedoUI() {
    const btnUndo = document.getElementById('btnUndo');
    const btnRedo = document.getElementById('btnRedo');
    if (btnUndo) {
        if (undoStack.length > 0) {
            btnUndo.disabled = false;
            btnUndo.removeAttribute('disabled');
            const top = undoStack[undoStack.length - 1];
            btnUndo.title = `Undo: ${top.description} (Ctrl+Z)`;
        } else {
            btnUndo.disabled = true;
            btnUndo.setAttribute('disabled', 'true');
            btnUndo.title = 'Undo (Ctrl+Z)';
        }
    }
    if (btnRedo) {
        if (redoStack.length > 0) {
            btnRedo.disabled = false;
            btnRedo.removeAttribute('disabled');
            const top = redoStack[redoStack.length - 1];
            btnRedo.title = `Redo: ${top.description} (Ctrl+Y)`;
        } else {
            btnRedo.disabled = true;
            btnRedo.setAttribute('disabled', 'true');
            btnRedo.title = 'Redo (Ctrl+Y)';
        }
    }
}

async function applySnapshotState(targetState) {
    if (!targetState || !Array.isArray(targetState) || targetState.length === 0) return;

    for (const item of targetState) {
        let curIdx = loadedTracks.findIndex(t => t.filepath.toLowerCase() === item.filepath.toLowerCase());
        if (curIdx === -1 && item.index >= 0 && item.index < loadedTracks.length) {
            curIdx = item.index;
        }
        if (curIdx === -1) {
            const stem = getFilenameStem(item.filename).toLowerCase();
            curIdx = loadedTracks.findIndex(t => getFilenameStem(t.filename).toLowerCase() === stem);
        }
        if (curIdx === -1) continue;

        let cur = loadedTracks[curIdx];
        let currentFilepath = cur.filepath;

        // 1. Restore file rename if needed
        if (cur.filename !== item.filename) {
            try {
                const renResp = await fetch('/api/rename_file_direct', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ filepath: currentFilepath, new_filename: item.filename })
                });
                const renRes = await renResp.json();
                if (renRes.track) {
                    loadedTracks[curIdx] = renRes.track;
                    cur = loadedTracks[curIdx];
                    currentFilepath = renRes.new_filepath || cur.filepath;
                }
            } catch (e) {
                console.error('Error undoing rename:', e);
            }
        }

        // 2. Restore metadata tags & cover
        const tagsDict = {
            title: [item.title !== '-' ? item.title : ''],
            artist: Array.isArray(item.artist) ? item.artist : (item.artist_disp && item.artist_disp !== '-' ? [item.artist_disp] : []),
            album_artist: Array.isArray(item.album_artist) ? item.album_artist : (item.album_artist_disp && item.album_artist_disp !== '-' ? [item.album_artist_disp] : []),
            album: [item.album !== '-' ? item.album : ''],
            year: [item.year !== '-' ? item.year : ''],
            track: [item.track !== '-' ? item.track : ''],
            genre: Array.isArray(item.genre) ? item.genre : (item.genre_disp && item.genre_disp !== '-' ? [item.genre_disp] : []),
            comment: item.comment !== '-' ? item.comment : ''
        };

        try {
            const saveResp = await fetch('/api/save_tags', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    filepath: currentFilepath,
                    tags: tagsDict,
                    cover_b64: item.cover_b64
                })
            });
            const saveRes = await saveResp.json();
            if (saveRes.track) {
                loadedTracks[curIdx] = saveRes.track;
            }
        } catch (e) {
            console.error('Error undoing tags save:', e);
        }
    }

    renderTable();
    if (selectedTrackIndices.length > 0) {
        const activeIdx = selectedTrackIndices[0];
        if (loadedTracks[activeIdx]) {
            populateTagPanel(loadedTracks[activeIdx], selectedTrackIndices);
        }
    }
}

async function executeUndo() {
    if (undoStack.length === 0) {
        updateStatus("ℹ️ Nothing to undo");
        return;
    }
    const action = undoStack.pop();
    redoStack.push(action);
    updateUndoRedoUI();

    updateStatus(`↩️ Undoing: ${action.description}...`, true);
    await applySnapshotState(action.before);
    updateStatus(`↩️ Undone: ${action.description}`);
}

async function executeRedo() {
    if (redoStack.length === 0) {
        updateStatus("ℹ️ Nothing to redo");
        return;
    }
    const action = redoStack.pop();
    undoStack.push(action);
    updateUndoRedoUI();

    updateStatus(`↪️ Redoing: ${action.description}...`, true);
    await applySnapshotState(action.after);
    updateStatus(`↪️ Redone: ${action.description}`);
}

function closeAllModals() {
    document.getElementById('spekModal').classList.add('hidden');
    document.getElementById('settingsModal').classList.add('hidden');
    document.getElementById('extendedTagsModal').classList.add('hidden');
    document.getElementById('extEditTagModal').classList.add('hidden');
    hideRenameSubmenu();
}

// Settings Controller & Custom Genre Manager
function setupSettingsModal() {
    const btnSettings = document.getElementById('btnSettings');
    const modal = document.getElementById('settingsModal');
    const btnClose = document.getElementById('btnCloseSettings');
    const btnSave = document.getElementById('btnSaveSettings');

    btnSettings.addEventListener('click', () => {
        modal.classList.remove('hidden');
        renderSettingsCustomBadges();
        renderSettingsTitleExceptions();
        checkContextMenuStatus();
    });

    btnClose.addEventListener('click', () => {
        modal.classList.add('hidden');
    });

    // Windows Explorer Context Menu Toggle Button
    const btnToggleCtx = document.getElementById('btnToggleContextMenu');
    if (btnToggleCtx) {
        btnToggleCtx.addEventListener('click', () => {
            fetch('/api/context_menu', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'toggle' })
            })
            .then(r => r.json())
            .then(res => {
                updateContextMenuUI(res.registered);
                updateStatus(res.message || (res.registered ? "✅ Added to Windows Context Menu" : "ℹ️ Removed from Windows Context Menu"));
            })
            .catch(err => console.error('Error toggling context menu:', err));
        });
    }

    // Ambient Glow Intensity Slider live listener
    const sliderIntensity = document.getElementById('settingAmbientIntensity');
    const valIntensity = document.getElementById('ambientIntensityVal');
    if (sliderIntensity) {
        sliderIntensity.addEventListener('input', (e) => {
            const val = e.target.value;
            if (valIntensity) valIntensity.textContent = `${val}%`;
            appConfig.ambient_intensity = parseInt(val, 10);
            updateTagPanelBlurredBg();
        });
    }

    btnSave.addEventListener('click', () => {
        const chkBlurred = document.getElementById('settingBlurredArtworkBg');
        const chkDynamicPlayer = document.getElementById('settingDynamicPlayerTheme');
        const sliderIntensity = document.getElementById('settingAmbientIntensity');
        appConfig = {
            ...appConfig,
            flac_path: document.getElementById('settingFlacPath').value.trim(),
            wav_path: document.getElementById('settingWavPath').value.trim(),
            move_flac_enabled: document.getElementById('settingMoveFlac').checked,
            move_wav_enabled: document.getElementById('settingMoveWav').checked,
            auto_extended_comment: document.getElementById('settingAutoExtended').checked,
            optimize_artwork_on_save: document.getElementById('settingAutoOptimize').checked,
            blurred_artwork_bg: chkBlurred ? chkBlurred.checked : true,
            dynamic_player_theme: chkDynamicPlayer ? chkDynamicPlayer.checked : true,
            ambient_intensity: sliderIntensity ? parseInt(sliderIntensity.value, 10) : (appConfig.ambient_intensity || 75),
            rename_pattern: document.getElementById('settingRenamePattern').value,
            title_case_exceptions: appConfig.title_case_exceptions || [
                'EDMMARO', 'YuB', 'GIORGIONE',
                'VIP', 'RMX', 'B2B', 'DJ', 'MC', 'ID', 'EP', 'LP', 'OST',
                'II', 'III', 'IV', 'VI', 'VII', 'VIII', 'IX', 'XI', 'XII'
            ]
        };
        updateRenamePatternUI(appConfig.rename_pattern);
        updateTagPanelBlurredBg();
        updatePlayerMaterialTheme();

        fetch('/api/settings', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(appConfig)
        })
        .then(r => r.json())
        .then(() => {
            modal.classList.add('hidden');
            renderAllGenreChips();
            updateStatus("✅ Settings saved successfully");
        });
    });

    // Custom Badge Add Button
    const btnAddBadge = document.getElementById('btnAddCustomBadge');
    if (btnAddBadge) {
        btnAddBadge.addEventListener('click', () => {
            const codeInput = document.getElementById('inputNewBadgeCode');
            const code = codeInput.value.trim();
            const color = document.getElementById('selectNewBadgeColor').value;
            const icon = document.getElementById('selectNewBadgeIcon').value;

            if (!code) {
                alert("Please enter a badge code (e.g. HardTechno).");
                return;
            }

            if (!appConfig.custom_genres) appConfig.custom_genres = [];

            const exists = appConfig.custom_genres.some(c => c.code.toLowerCase() === code.toLowerCase());
            if (!exists) {
                appConfig.custom_genres.push({ name: code, code: code, icon: icon, color: color });
                codeInput.value = '';
                renderSettingsCustomBadges();
                renderAllGenreChips();
            } else {
                alert(`Badge '${code}' already exists.`);
            }
        });
    }

    // Title Capitalization Exception Add Button & Enter Handler
    const btnAddTitleExc = document.getElementById('btnAddTitleException');
    const inputNewTitleExc = document.getElementById('inputNewTitleException');
    const addTitleExcFn = () => {
        if (!inputNewTitleExc) return;
        const val = inputNewTitleExc.value.trim();
        if (!val) return;
        if (!appConfig.title_case_exceptions) {
            appConfig.title_case_exceptions = [
                'EDMMARO', 'YuB', 'GIORGIONE',
                'VIP', 'RMX', 'B2B', 'DJ', 'MC', 'ID', 'EP', 'LP', 'OST',
                'II', 'III', 'IV', 'VI', 'VII', 'VIII', 'IX', 'XI', 'XII'
            ];
        }
        if (!appConfig.title_case_exceptions.includes(val)) {
            appConfig.title_case_exceptions.push(val);
            inputNewTitleExc.value = '';
            renderSettingsTitleExceptions();
        } else {
            alert(`Exception "${val}" already exists.`);
        }
    };
    if (btnAddTitleExc) btnAddTitleExc.addEventListener('click', addTitleExcFn);
    if (inputNewTitleExc) {
        inputNewTitleExc.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                addTitleExcFn();
            }
        });
    }

    // Browse Folder Buttons
    document.getElementById('btnBrowseFlac').addEventListener('click', async () => {
        if (window.pywebview && window.pywebview.api && window.pywebview.api.open_folder) {
            const folder = await window.pywebview.api.open_folder();
            if (folder) document.getElementById('settingFlacPath').value = folder;
        }
    });

    document.getElementById('btnBrowseWav').addEventListener('click', async () => {
        if (window.pywebview && window.pywebview.api && window.pywebview.api.open_folder) {
            const folder = await window.pywebview.api.open_folder();
            if (folder) document.getElementById('settingWavPath').value = folder;
        }
    });

    // Open in Explorer Buttons
    document.getElementById('btnOpenFlacExplorer').addEventListener('click', () => {
        const p = document.getElementById('settingFlacPath').value.trim();
        if (p) openInExplorer(p);
        else alert("Please specify a FLAC destination folder first.");
    });

    document.getElementById('btnOpenWavExplorer').addEventListener('click', () => {
        const p = document.getElementById('settingWavPath').value.trim();
        if (p) openInExplorer(p);
        else alert("Please specify a WAV destination folder first.");
    });
}

// --- Mirco Artwork Identity & Easter Egg Controller ---
function setupMircoEasterEgg() {
    const btn = document.getElementById('btnMircoEasterEgg');
    const tableLogo = document.getElementById('tableTitleLogo');
    const settingsLogo = document.getElementById('settingsHeroLogo');
    const modal = document.getElementById('mircoEasterEggModal');
    const btnClose = document.getElementById('btnCloseMircoModal');
    if (!modal) return;

    const needle = modal.querySelector('#sec-needle');
    const svgEl = modal.querySelector('.mirco-sectional-svg');

    let clickCount = 0;
    let lastClickTime = 0;
    let trackingRaf = null;

    function updateNeedleAngle(e) {
        if (!needle || modal.classList.contains('hidden')) return;
        const pivot = modal.querySelector('#needlePivot');
        const pRect = pivot ? pivot.getBoundingClientRect() : null;
        if (!pRect) return;

        const centerX = pRect.left + pRect.width / 2;
        const centerY = pRect.top + pRect.height / 2;

        const dx = e.clientX - centerX;
        const dy = e.clientY - centerY;
        const angleDeg = Math.atan2(dy, dx) * (180 / Math.PI);

        needle.style.transform = `rotate(${angleDeg.toFixed(2)}deg)`;
    }

    function onMouseMove(e) {
        if (trackingRaf) cancelAnimationFrame(trackingRaf);
        trackingRaf = requestAnimationFrame(() => updateNeedleAngle(e));
    }

    function handleSecretClick(e) {
        // Must hold Ctrl key to accumulate secret clicks
        if (!e.ctrlKey) {
            clickCount = 0;
            return;
        }

        const now = Date.now();
        // Reset counter if more than 3.5 seconds have elapsed between clicks
        if (now - lastClickTime > 3500) {
            clickCount = 0;
        }
        lastClickTime = now;
        clickCount++;

        if (clickCount >= 10) {
            clickCount = 0;
            openModal(e.currentTarget);
        }
    }

    function openModal(triggerElement) {
        modal.classList.remove('hidden');
        window.addEventListener('mousemove', onMouseMove, { passive: true });
        const targetEl = triggerElement || btn || tableLogo || settingsLogo;
        const rect = targetEl ? targetEl.getBoundingClientRect() : { left: window.innerWidth / 2, top: window.innerHeight / 2, width: 0, height: 0 };
        burstMircoParticles(rect.left + rect.width / 2, rect.top + rect.height / 2);
        playMircoSynthChime(false);
    }

    function closeModal() {
        modal.classList.add('hidden');
        window.removeEventListener('mousemove', onMouseMove);
        if (trackingRaf) cancelAnimationFrame(trackingRaf);
        if (needle) needle.style.transform = 'rotate(0deg)';
    }

    if (btn) btn.addEventListener('click', handleSecretClick);
    if (tableLogo) tableLogo.addEventListener('click', handleSecretClick);
    if (settingsLogo) settingsLogo.addEventListener('click', handleSecretClick);
    if (btnClose) btnClose.addEventListener('click', closeModal);

    const sectionContainer = modal.querySelector('.mirco-section-container');
    if (sectionContainer) {
        sectionContainer.addEventListener('click', () => {
            const rect = sectionContainer.getBoundingClientRect();
            burstMircoParticles(rect.left + rect.width / 2, rect.top + rect.height / 2);
            playMircoSynthChime(true);
        });
    }

    modal.addEventListener('click', (e) => {
        if (e.target === modal) closeModal();
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !modal.classList.contains('hidden')) {
            closeModal();
        }
    });
}

function playMircoSynthChime(isScratch = false) {
    try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        if (ctx.state === 'suspended') ctx.resume();

        if (isScratch) {
            // Vinyl scratch synthesizer sweep
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            const filter = ctx.createBiquadFilter();

            osc.type = 'sawtooth';
            filter.type = 'bandpass';
            filter.frequency.setValueAtTime(320, ctx.currentTime);
            filter.frequency.exponentialRampToValueAtTime(3400, ctx.currentTime + 0.12);
            filter.frequency.exponentialRampToValueAtTime(160, ctx.currentTime + 0.32);

            osc.frequency.setValueAtTime(140, ctx.currentTime);
            osc.frequency.linearRampToValueAtTime(480, ctx.currentTime + 0.1);
            osc.frequency.linearRampToValueAtTime(70, ctx.currentTime + 0.32);

            gain.gain.setValueAtTime(0.22, ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);

            osc.connect(filter);
            filter.connect(gain);
            gain.connect(ctx.destination);

            osc.start();
            osc.stop(ctx.currentTime + 0.36);
        } else {
            // Celebratory musical chord/arpeggio: C5 (523Hz), E5 (659Hz), G5 (784Hz), C6 (1046Hz)
            const notes = [523.25, 659.25, 783.99, 1046.50];
            notes.forEach((freq, idx) => {
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();
                osc.type = 'triangle';
                osc.frequency.value = freq;

                const t = ctx.currentTime + idx * 0.075;
                gain.gain.setValueAtTime(0.001, t);
                gain.gain.linearRampToValueAtTime(0.18, t + 0.02);
                gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.38);

                osc.connect(gain);
                gain.connect(ctx.destination);
                osc.start(t);
                osc.stop(t + 0.4);
            });
        }
    } catch (e) {
        // Fallback silently if audio context unavailable
    }
}

function burstMircoParticles(originX, originY) {
    const emojis = ['🎵', '💿', '✨', '⚡', '🎧', '🔥', '🏷️', '🎶'];
    const ox = originX || window.innerWidth / 2;
    const oy = originY || window.innerHeight / 2;
    for (let i = 0; i < 16; i++) {
        const el = document.createElement('div');
        el.className = 'mirco-particle';
        el.innerText = emojis[Math.floor(Math.random() * emojis.length)];
        const angle = (Math.PI * 2 * i) / 16 + (Math.random() - 0.5) * 0.35;
        const dist = 60 + Math.random() * 100;
        const dx = Math.cos(angle) * dist + 'px';
        const dy = Math.sin(angle) * dist + 'px';
        const rot = (Math.random() * 360 - 180) + 'deg';
        el.style.left = `${ox}px`;
        el.style.top = `${oy}px`;
        el.style.setProperty('--dx', dx);
        el.style.setProperty('--dy', dy);
        el.style.setProperty('--rot', rot);
        document.body.appendChild(el);
        setTimeout(() => el.remove(), 1600);
    }
}

function checkContextMenuStatus() {
    fetch('/api/context_menu')
        .then(r => r.json())
        .then(res => {
            updateContextMenuUI(res.registered);
        })
        .catch(err => console.error('Error checking context menu status:', err));
}

function updateContextMenuUI(isRegistered) {
    const badge = document.getElementById('badgeContextMenuStatus');
    const text = document.getElementById('btnToggleContextMenuText');
    const icon = document.getElementById('iconContextMenuToggle');
    const btn = document.getElementById('btnToggleContextMenu');
    if (!badge || !text || !btn) return;

    if (isRegistered) {
        badge.className = 'text-[9.5px] px-2 py-0.5 rounded-full bg-emerald-950/80 text-emerald-300 font-semibold border border-emerald-700/60';
        badge.innerText = 'Enabled in Explorer';
        text.innerText = 'Remove from Windows Context Menu';
        if (icon) icon.className = 'fa-solid fa-trash-can text-xs text-rose-300';
        btn.className = 'btn text-xs flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-700/60 text-rose-300 hover:bg-rose-950/40';
    } else {
        badge.className = 'text-[9.5px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 font-semibold border border-slate-700';
        badge.innerText = 'Not Registered';
        text.innerText = 'Enable Windows Right-Click Menu';
        if (icon) icon.className = 'fa-solid fa-plus-circle text-xs text-blue-300';
        btn.className = 'btn btn-primary text-xs flex items-center gap-1.5 px-3 py-1.5 rounded-lg';
    }
}

function renderSettingsCustomBadges() {
    const list = document.getElementById('settingCustomBadgesList');
    if (!list) return;
    list.innerHTML = '';

    const customs = appConfig.custom_genres || [];
    if (customs.length === 0) {
        list.innerHTML = `<span class="text-[10px] text-slate-500 py-1">No custom badges added yet. Add some below!</span>`;
        return;
    }

    customs.forEach((c, idx) => {
        const badge = document.createElement('div');
        badge.className = `genre-badge-chip ${c.color || 'chip-blue'} flex items-center gap-1.5`;
        badge.innerHTML = `
            <i class="fa-solid ${c.icon || 'fa-music'} text-xs"></i>
            <span>${c.code}</span>
            <button type="button" class="ml-1 text-slate-400 hover:text-rose-400 text-[10px]" title="Remove ${c.code}">
                <i class="fa-solid fa-xmark"></i>
            </button>
        `;

        badge.querySelector('button').onclick = (e) => {
            e.stopPropagation();
            appConfig.custom_genres.splice(idx, 1);
            renderSettingsCustomBadges();
            renderAllGenreChips();
        };

        list.appendChild(badge);
    });
}

function renderSettingsTitleExceptions() {
    const list = document.getElementById('settingTitleExceptionsList');
    if (!list) return;
    list.innerHTML = '';

    const exceptions = appConfig.title_case_exceptions || [
        'EDMMARO', 'YuB', 'GIORGIONE',
        'VIP', 'RMX', 'B2B', 'DJ', 'MC', 'ID', 'EP', 'LP', 'OST',
        'II', 'III', 'IV', 'VI', 'VII', 'VIII', 'IX', 'XI', 'XII'
    ];
    if (exceptions.length === 0) {
        list.innerHTML = `<span class="text-[10px] text-slate-500 py-1">No custom exceptions defined.</span>`;
        return;
    }

    exceptions.forEach((exc, idx) => {
        const badge = document.createElement('div');
        badge.className = 'flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-sky-950/70 border border-sky-600/40 text-sky-200 text-xs font-mono font-semibold';
        badge.innerHTML = `
            <span>${exc}</span>
            <button type="button" class="ml-1 text-slate-400 hover:text-rose-400 text-[10px]" title="Remove ${exc}">
                <i class="fa-solid fa-xmark"></i>
            </button>
        `;

        badge.querySelector('button').onclick = (e) => {
            e.stopPropagation();
            appConfig.title_case_exceptions.splice(idx, 1);
            renderSettingsTitleExceptions();
        };

        list.appendChild(badge);
    });
}

function openInExplorer(path) {
    fetch('/api/open_explorer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path })
    })
    .then(r => r.json())
    .then(res => {
        if (res.error) alert(`Could not open folder: ${res.error}`);
    });
}

function loadSettings() {
    fetch('/api/settings')
        .then(res => res.json())
        .then(cfg => {
            appConfig = { ...appConfig, ...cfg };
            document.getElementById('settingFlacPath').value = cfg.flac_path || '';
            document.getElementById('settingWavPath').value = cfg.wav_path || '';
            document.getElementById('settingMoveFlac').checked = cfg.move_flac_enabled !== false;
            document.getElementById('settingMoveWav').checked = cfg.move_wav_enabled !== false;
            document.getElementById('settingAutoExtended').checked = cfg.auto_extended_comment !== false;
            document.getElementById('settingAutoOptimize').checked = cfg.optimize_artwork_on_save !== false;
            const chkBlurred = document.getElementById('settingBlurredArtworkBg');
            if (chkBlurred) {
                chkBlurred.checked = cfg.blurred_artwork_bg !== false;
            }
            const chkDynamicPlayer = document.getElementById('settingDynamicPlayerTheme');
            if (chkDynamicPlayer) {
                chkDynamicPlayer.checked = cfg.dynamic_player_theme !== false;
            }
            if (cfg.rename_pattern) {
                appConfig.rename_pattern = cfg.rename_pattern;
            }
            if (cfg.title_case_exceptions) {
                appConfig.title_case_exceptions = cfg.title_case_exceptions;
            }

            // Restore table columns from persistent settings.json
            if (Array.isArray(cfg.table_columns) && cfg.table_columns.length > 0) {
                if (applyLoadedColumnsConfig(cfg.table_columns)) {
                    try {
                        localStorage.setItem('timetag_table_columns_v3', JSON.stringify(
                            tableColumns.map(c => ({ id: c.id, width: c.width, visible: c.visible }))
                        ));
                    } catch(e) {}
                    renderTableHeader();
                    renderTable();
                    renderColumnCheckboxes();
                }
            }

            if (cfg.ambient_intensity !== undefined) {
                appConfig.ambient_intensity = cfg.ambient_intensity;
            }
            const sliderIntensity = document.getElementById('settingAmbientIntensity');
            const valIntensity = document.getElementById('ambientIntensityVal');
            if (sliderIntensity) {
                sliderIntensity.value = appConfig.ambient_intensity || 75;
            }
            if (valIntensity) {
                valIntensity.textContent = `${sliderIntensity ? sliderIntensity.value : (appConfig.ambient_intensity || 75)}%`;
            }

            // Restore tag panel width if saved
            const savedPanelWidth = cfg.tag_panel_width || parseInt(localStorage.getItem('timetag_panel_width'), 10);
            if (savedPanelWidth && savedPanelWidth >= 280 && savedPanelWidth <= 600) {
                const tagPanel = document.querySelector('.tag-panel');
                if (tagPanel) tagPanel.style.width = `${savedPanelWidth}px`;
            }

            updateTagPanelBlurredBg();
            updateRenamePatternUI(appConfig.rename_pattern || 'artist_title');
            renderAllGenreChips();
            renderSettingsCustomBadges();
            renderSettingsTitleExceptions();
        })
        .catch(err => console.error('Error loading settings:', err));
}

// Multi-Selection & Deselection Comment Assistant
function setupCommentGenreAssistant() {
    const commentInput = document.getElementById('tagComment');
    const btnToggleExt = document.getElementById('btnToggleExtendedComment');
    const btnClear = document.getElementById('btnClearComment');
    const searchFilter = document.getElementById('genreSearchFilter');

    if (searchFilter) {
        searchFilter.addEventListener('input', (e) => {
            renderAllGenreChips(e.target.value);
        });
    }

    btnToggleExt.addEventListener('click', () => {
        let cur = commentInput.value.trim();
        if (/\bExtended\b/i.test(cur)) {
            cur = cur.replace(/\s*\bExtended\b/gi, '').trim();
            btnToggleExt.classList.remove('btn-extended-active');
            btnToggleExt.innerText = '+ Extended';
        } else {
            cur = cur ? `${cur} Extended` : 'Extended';
            btnToggleExt.classList.add('btn-extended-active');
            btnToggleExt.innerText = '✓ Extended';
        }
        commentInput.value = cur;
        markPanelDirty('comment');
        updateCommentUIState();
    });

    btnClear.addEventListener('click', () => {
        commentInput.value = '';
        markPanelDirty('comment');
        btnToggleExt.classList.remove('btn-extended-active');
        btnToggleExt.innerText = '+ Extended';
        updateCommentUIState();
    });

    commentInput.addEventListener('input', () => {
        markPanelDirty('comment');
        updateCommentUIState();
    });
}

function isExtendedTrack(track) {
    if (!track) return false;
    const testStr = `${track.filename || ''} ${track.title || ''} ${track.comment || ''}`;
    return /\b(Extended|Club Mix|Original Mix)\b/i.test(testStr) || /[\(\[]\s*Extended/i.test(testStr);
}

// Parse current genres list from comment string (keeps only valid 'My Genres' in order)
function getSelectedGenresFromComment(commentStr) {
    if (!commentStr) return [];
    let working = String(commentStr)
        .replace(/\bDelivered\s+By\s+Inflyte\b/gi, ' ')
        .replace(/https?:\/\/\S+/gi, ' ')
        .replace(/www\.\S+/gi, ' ')
        .replace(/\b[a-z0-9.-]+\.(?:com|net|org|io|co|uk|de|it|fr|nl|me|fm|to|ly|app|info|biz|tv|cc|gg|xyz|link)\b(?:\/\S*)?/gi, ' ')
        .replace(/\s*\bExtended\b/gi, ' ')
        .trim();
    if (!working) return [];

    const catalog = getAllGenresCatalog();
    const entries = [];
    const seenPatterns = new Set();

    const addEntry = (pat, code) => {
        const p = (pat || '').trim();
        const c = (code || '').trim();
        if (p && c && !seenPatterns.has(p.toLowerCase())) {
            seenPatterns.add(p.toLowerCase());
            entries.push({ pat: p, code: c });
        }
    };

    catalog.forEach(g => {
        addEntry(g.code, g.code);
        if (g.name) {
            addEntry(g.name, g.code);
            addEntry(g.name.replace(/\s+/g, ''), g.code);
        }
    });

    entries.sort((a, b) => b.pat.length - a.pat.length);

    const matches = [];
    entries.forEach(({ pat, code }) => {
        const escaped = pat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const lookahead = pat.endsWith('+') ? '(?![A-Za-z0-9])' : '(?![A-Za-z0-9+])';
        const regex = new RegExp(`(?<![A-Za-z0-9])${escaped}${lookahead}`, 'gi');
        let m;
        while ((m = regex.exec(working)) !== null) {
            matches.push({ index: m.index, code });
        }
        working = working.replace(regex, match => ' '.repeat(match.length));
    });

    matches.sort((a, b) => a.index - b.index);

    const found = [];
    const seenCodes = new Set();
    matches.forEach(({ code }) => {
        const low = code.toLowerCase();
        if (!seenCodes.has(low)) {
            seenCodes.add(low);
            found.push(code);
        }
    });

    return found;
}

function cleanCommentToMyGenres(commentStr) {
    if (!commentStr) return '';
    const hasExtended = /\bExtended\b/i.test(commentStr);
    const genres = getSelectedGenresFromComment(commentStr);
    if (hasExtended) {
        genres.push('Extended');
    }
    return genres.join(' ');
}

function addGenreToComment(genreCode) {
    const commentInput = document.getElementById('tagComment');
    if (!commentInput) return;
    const btnToggleExt = document.getElementById('btnToggleExtendedComment');
    let curText = commentInput.value.trim();

    const currentTrack = selectedTrackIndices.length > 0 ? loadedTracks[selectedTrackIndices[0]] : null;
    const isExt = (btnToggleExt && btnToggleExt.classList.contains('btn-extended-active')) || 
                  /\bExtended\b/i.test(curText) || 
                  (currentTrack && isExtendedTrack(currentTrack));

    let selectedGenres = getSelectedGenresFromComment(curText);

    const existsIdx = selectedGenres.findIndex(g => g.toLowerCase() === String(genreCode).toLowerCase());
    if (existsIdx === -1) {
        selectedGenres.push(genreCode);
        let newComment = selectedGenres.join(' ');
        if (isExt) {
            newComment = newComment ? `${newComment} Extended` : 'Extended';
            if (btnToggleExt) {
                btnToggleExt.classList.add('btn-extended-active');
                btnToggleExt.innerText = '✓ Extended';
            }
        }
        commentInput.value = newComment;
        markPanelDirty('comment');
        updateCommentUIState();
    }
}

function syncGenreToComment(genreVal) {
    if (!genreVal || typeof genreVal !== 'string') return;
    const rawParts = genreVal.split(/[/\\,;]+/);
    rawParts.forEach(part => {
        const cleanVal = part.trim().toLowerCase();
        if (!cleanVal) return;
        const norm = cleanVal.replace(/[\s\-_]+/g, '');

        if (cleanVal === 'bootleg' || /\bbootleg\b/i.test(cleanVal)) {
            addGenreToComment('Remix+');
        } else if (cleanVal === 'bootmash' || /\bbootmash\b/i.test(cleanVal)) {
            addGenreToComment('Mashup');
        } else if (norm === 'electrohouse' || /\belectro\s*house\b/i.test(cleanVal)) {
            addGenreToComment('ElectroHouse');
        } else if (cleanVal === 'electro' || /\belectro\b/i.test(cleanVal)) {
            addGenreToComment('Electro');
        } else if (norm === 'futurehouse' || /\bfuture\s*house\b/i.test(cleanVal)) {
            addGenreToComment('FutureHouse');
        }
    });
}

// Toggle genre code in comment (multi-selection & deselection with guaranteed Extended suffix if track is extended)
function toggleGenreInComment(genreCode) {
    const commentInput = document.getElementById('tagComment');
    const btnToggleExt = document.getElementById('btnToggleExtendedComment');
    let curText = commentInput.value.trim();

    const currentTrack = selectedTrackIndices.length > 0 ? loadedTracks[selectedTrackIndices[0]] : null;
    const isExt = btnToggleExt.classList.contains('btn-extended-active') || 
                  /\bExtended\b/i.test(curText) || 
                  (currentTrack && isExtendedTrack(currentTrack));

    let selectedGenres = getSelectedGenresFromComment(curText);

    const existsIdx = selectedGenres.findIndex(g => g.toLowerCase() === genreCode.toLowerCase());
    if (existsIdx !== -1) {
        // Deselect / Remove
        selectedGenres.splice(existsIdx, 1);
    } else {
        // Multi-select / Add
        selectedGenres.push(genreCode);
    }

    let newComment = selectedGenres.join(' ');
    if (isExt) {
        newComment = newComment ? `${newComment} Extended` : 'Extended';
        btnToggleExt.classList.add('btn-extended-active');
        btnToggleExt.innerText = '✓ Extended';
    }

    commentInput.value = newComment;
    markPanelDirty('comment');

    // Automatically clean search filter input after choosing a comment genre
    const filterInput = document.getElementById('genreSearchFilter');
    if (filterInput && filterInput.value.trim() !== '') {
        filterInput.value = '';
        renderAllGenreChips('');
    } else {
        updateCommentUIState();
    }
}

function updateCommentUIState() {
    const commentInput = document.getElementById('tagComment');
    const btnToggleExt = document.getElementById('btnToggleExtendedComment');
    if (!commentInput || !btnToggleExt) return;
    
    const text = commentInput.value.trim();

    if (/\bExtended\b/i.test(text)) {
        btnToggleExt.classList.add('btn-extended-active');
        btnToggleExt.innerText = '✓ Extended';
    } else {
        btnToggleExt.classList.remove('btn-extended-active');
        btnToggleExt.innerText = '+ Extended';
    }

    const selectedGenres = getSelectedGenresFromComment(text).map(g => g.toLowerCase());

    document.querySelectorAll('#allGenreChipsContainer .genre-badge-chip').forEach(chip => {
        const chipGenre = (chip.getAttribute('data-genre') || '').toLowerCase();
        if (chipGenre && selectedGenres.includes(chipGenre)) {
            chip.classList.add('active');
        } else {
            chip.classList.remove('active');
        }
    });
}

// Cover Art Optimization & Context Menu
function setupCoverContextMenu() {
    const coverBox = document.getElementById('coverBox');
    const menu = document.getElementById('coverContextMenu');

    coverBox.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        hideContextMenu();

        menu.classList.remove('hidden');
        const menuW = 220;
        const menuH = 200;
        let x = e.clientX;
        let y = e.clientY;
        if (x + menuW > window.innerWidth) x = window.innerWidth - menuW - 10;
        if (y + menuH > window.innerHeight) y = window.innerHeight - menuH - 10;
        menu.style.left = `${Math.max(10, x)}px`;
        menu.style.top = `${Math.max(10, y)}px`;
    });

    document.addEventListener('click', (e) => {
        if (!menu.contains(e.target)) hideCoverContextMenu();
    });

    menu.querySelectorAll('.ctx-item').forEach(btn => {
        btn.addEventListener('click', () => {
            const action = btn.getAttribute('data-cover-action');
            handleCoverAction(action);
            hideCoverContextMenu();
        });
    });

    document.getElementById('btnOptimizeCover').addEventListener('click', () => {
        optimizeActiveCoverArt();
    });
}

function hideCoverContextMenu() {
    const menu = document.getElementById('coverContextMenu');
    if (menu) menu.classList.add('hidden');
}

function handleCoverAction(action) {
    switch (action) {
        case 'optimize':
            optimizeActiveCoverArt();
            break;
        case 'apple-music':
            openAppleMusicArtworkModal();
            break;
        case 'replace':
            triggerCoverPick();
            break;
        case 'copy':
            copyActiveCoverArt();
            break;
        case 'export':
            exportActiveCoverArt();
            break;
        case 'remove':
            setCoverPlaceholder();
            currentCoverB64 = '';
            updateSaveButtonUI();
            selectedTrackIndices.forEach(idx => {
                if (loadedTracks[idx]) loadedTracks[idx].cover_b64 = null;
            });
            renderTable();
            updateStatus("Cover artwork removed");
            break;
    }
}

// --- Apple Music Artwork Finder (Ben Dodson Engine) ---
function setupAppleMusicModal() {
    const modal = document.getElementById('appleMusicArtworkModal');
    const btnClose = document.getElementById('btnCloseAppleMusicModal');
    const btnCloseFooter = document.getElementById('btnCloseAppleMusicFooter');
    const btnSearch = document.getElementById('btnRunAppleMusicSearch');
    const inputQuery = document.getElementById('appleMusicSearchQuery');
    const btnClear = document.getElementById('btnClearAppleMusicQuery');
    const selectStorefront = document.getElementById('appleMusicStorefront');

    if (!modal) return;

    if (btnClose) btnClose.addEventListener('click', closeAppleMusicArtworkModal);
    if (btnCloseFooter) btnCloseFooter.addEventListener('click', closeAppleMusicArtworkModal);

    modal.addEventListener('click', (e) => {
        if (e.target === modal) {
            closeAppleMusicArtworkModal();
        }
    });

    if (btnSearch) {
        btnSearch.addEventListener('click', () => {
            const q = inputQuery ? inputQuery.value.trim() : '';
            const sf = selectStorefront ? selectStorefront.value : 'nz';
            if (q) executeAppleMusicSearch(q, sf);
        });
    }

    if (inputQuery) {
        inputQuery.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                const q = inputQuery.value.trim();
                const sf = selectStorefront ? selectStorefront.value : 'nz';
                if (q) executeAppleMusicSearch(q, sf);
            } else if (e.key === 'Escape') {
                closeAppleMusicArtworkModal();
            }
        });

        inputQuery.addEventListener('input', () => {
            if (btnClear) {
                if (inputQuery.value.length > 0) {
                    btnClear.classList.remove('hidden');
                } else {
                    btnClear.classList.add('hidden');
                }
            }
        });
    }

    if (btnClear && inputQuery) {
        btnClear.addEventListener('click', () => {
            inputQuery.value = '';
            btnClear.classList.add('hidden');
            inputQuery.focus();
        });
    }

    if (selectStorefront && inputQuery) {
        selectStorefront.addEventListener('change', () => {
            const q = inputQuery.value.trim();
            if (q) executeAppleMusicSearch(q, selectStorefront.value);
        });
    }
}

function openAppleMusicArtworkModal() {
    const modal = document.getElementById('appleMusicArtworkModal');
    const inputQuery = document.getElementById('appleMusicSearchQuery');
    const selectStorefront = document.getElementById('appleMusicStorefront');
    const btnClear = document.getElementById('btnClearAppleMusicQuery');

    if (!modal) return;

    // Default to New Zealand (nz)
    if (selectStorefront) {
        selectStorefront.value = 'nz';
    }

    // Determine initial search query from active or selected track
    let initialQuery = '';
    let track = null;

    if (selectedTrackIndices.length > 0 && loadedTracks[selectedTrackIndices[0]]) {
        track = loadedTracks[selectedTrackIndices[0]];
    }

    let artist = '';
    let title = '';

    if (track) {
        artist = Array.isArray(track.artist) ? track.artist.join(' ') : (track.artist || '');
        title = track.title || '';
    }

    // Fallback to active UI panel values if track object doesn't have them
    if (!artist) {
        const artistVals = (typeof getArtistValues === 'function') ? getArtistValues() : [];
        if (artistVals.length > 0) artist = artistVals.join(' ');
        else {
            const el = document.getElementById('tagArtist');
            if (el && el.value.trim()) artist = el.value.trim();
        }
    }
    if (!title) {
        const el = document.getElementById('tagTitle');
        if (el && el.value.trim()) title = el.value.trim();
    }

    artist = artist.trim();
    title = title.trim();

    if (artist && title) {
        initialQuery = `${artist} ${title}`;
    } else if (title) {
        initialQuery = title;
    } else if (artist) {
        initialQuery = artist;
    } else if (track && track.filename) {
        // Remove file extension
        initialQuery = track.filename.replace(/\.[^/.]+$/, "").replace(/_/g, " ");
    }

    if (inputQuery) {
        inputQuery.value = initialQuery;
        if (btnClear) {
            if (initialQuery) btnClear.classList.remove('hidden');
            else btnClear.classList.add('hidden');
        }
    }

    modal.classList.remove('hidden');
    if (inputQuery) inputQuery.focus();

    if (initialQuery) {
        executeAppleMusicSearch(initialQuery, 'nz');
    }
}

function closeAppleMusicArtworkModal() {
    const modal = document.getElementById('appleMusicArtworkModal');
    if (modal) modal.classList.add('hidden');
}

function executeAppleMusicSearch(query, storefront = 'nz') {
    const loading = document.getElementById('appleMusicLoading');
    const empty = document.getElementById('appleMusicEmpty');
    const grid = document.getElementById('appleMusicGrid');
    const countBadge = document.getElementById('appleMusicResultCount');

    if (!grid) return;

    if (loading) loading.classList.remove('hidden');
    if (empty) empty.classList.add('hidden');
    grid.innerHTML = '';
    if (countBadge) countBadge.innerText = 'Searching...';

    fetch('/api/apple_music_search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, storefront })
    })
    .then(r => r.json())
    .then(res => {
        if (loading) loading.classList.add('hidden');
        const results = res.results || [];

        if (countBadge) {
            countBadge.innerText = `${results.length} result${results.length === 1 ? '' : 's'} found`;
        }

        if (results.length === 0) {
            if (empty) empty.classList.remove('hidden');
            return;
        }

        if (empty) empty.classList.add('hidden');

        results.forEach(item => {
            const card = document.createElement('div');
            card.className = 'apple-music-card group bg-slate-900/90 hover:bg-slate-800/90 border border-slate-800/90 hover:border-rose-500/50 rounded-xl p-2.5 flex flex-col gap-2 transition-all duration-150 hover:shadow-xl hover:shadow-rose-500/10';
            
            const thumbUrl = item.thumb_url || item.original_url || '';
            const origUrl = item.original_url || item.thumb_url || '';
            const dimText = (item.width && item.height) ? `${item.width}x${item.height}` : 'Original Res';
            const yearText = item.release_date ? item.release_date.substring(0, 4) : '';

            card.innerHTML = `
                <div class="relative aspect-square w-full rounded-lg overflow-hidden bg-black/60 border border-white/5">
                    <img src="${escapeHtml(thumbUrl)}" alt="${escapeHtml(item.title)}" class="w-full h-full object-cover transition-transform duration-200 group-hover:scale-105" loading="lazy">
                    <div class="absolute top-1.5 right-1.5 bg-black/80 backdrop-blur-md px-1.5 py-0.5 rounded text-[9.5px] font-mono font-bold text-rose-300 border border-rose-500/30">
                        ${escapeHtml(dimText)}
                    </div>
                    ${yearText ? `<div class="absolute bottom-1.5 left-1.5 bg-black/80 backdrop-blur-md px-1.5 py-0.5 rounded text-[9px] font-mono text-slate-300 border border-white/10">${escapeHtml(yearText)}</div>` : ''}
                </div>
                <div class="flex flex-col flex-1 min-w-0">
                    <h4 class="text-xs font-bold text-white truncate" title="${escapeHtml(item.title)}">${escapeHtml(item.title)}</h4>
                    <p class="text-[11px] text-slate-400 truncate" title="${escapeHtml(item.artist)}">${escapeHtml(item.artist)}</p>
                </div>
                <div class="flex items-center gap-1.5 pt-1">
                    <button type="button" class="btn-apply-artwork btn btn-primary flex-1 py-1 text-[11px] font-bold flex items-center justify-center gap-1.5 bg-gradient-to-r from-rose-600 to-pink-600 hover:from-rose-500 hover:to-pink-500 border-none shadow-md shadow-rose-600/30">
                        <i class="fa-solid fa-arrow-down-to-bracket text-xs"></i>
                        <span>Apply (1400x1400)</span>
                    </button>
                    ${item.url ? `
                    <a href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer" class="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors flex items-center justify-center text-xs" title="View on Apple Music">
                        <i class="fa-solid fa-arrow-up-right-from-square"></i>
                    </a>` : ''}
                </div>
            `;

            const btnApply = card.querySelector('.btn-apply-artwork');
            if (btnApply) {
                btnApply.addEventListener('click', () => {
                    applyAppleMusicArtwork(origUrl, btnApply);
                });
            }

            grid.appendChild(card);
        });
    })
    .catch(err => {
        if (loading) loading.classList.add('hidden');
        if (empty) empty.classList.remove('hidden');
        if (countBadge) countBadge.innerText = 'Search error';
        console.error('Apple Music Search Error:', err);
        updateStatus('⚠️ Error searching Apple Music: ' + err.message);
    });
}

function applyAppleMusicArtwork(originalUrl, btnEl) {
    if (!originalUrl) return;

    if (btnEl) {
        btnEl.disabled = true;
        btnEl.innerHTML = `<div class="spinner w-3 h-3 border-2 border-white/20 border-t-white rounded-full animate-spin"></div> <span>Optimizing...</span>`;
    }

    updateStatus("🌐 Fetching original Apple Music artwork & optimizing to 1400x1400 (<700KB)...", true);

    fetch('/api/fetch_cover_url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: originalUrl })
    })
    .then(r => r.json())
    .then(res => {
        if (res.image_b64) {
            setCoverArt(res.image_b64, res.width, res.height, res.size_kb);
            closeAppleMusicArtworkModal();
            updateStatus(`🖼️ Artwork applied from Apple Music: ${res.width}x${res.height} JPEG, ${res.size_kb} KB (<700KB)!`);
        } else {
            console.error('Failed to download Apple Music cover:', res.error);
            updateStatus(`⚠️ Could not apply Apple Music cover: ${res.error || 'Unknown error'}`);
            if (btnEl) {
                btnEl.disabled = false;
                btnEl.innerHTML = `<i class="fa-solid fa-arrow-down-to-bracket text-xs"></i> <span>Apply (1400x1400)</span>`;
            }
        }
    })
    .catch(err => {
        console.error('Error fetching artwork:', err);
        updateStatus('⚠️ Error applying artwork: ' + err.message);
        if (btnEl) {
            btnEl.disabled = false;
            btnEl.innerHTML = `<i class="fa-solid fa-arrow-down-to-bracket text-xs"></i> <span>Apply (1400x1400)</span>`;
        }
    });
}

function optimizeActiveCoverArt() {
    if (!currentCoverB64) {
        updateStatus("⚠️ No cover artwork to optimize.");
        return;
    }

    updateStatus("⚡ Optimizing artwork (Max 1400x1400 JPEG < 700KB)...");

    fetch('/api/optimize_cover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cover_b64: currentCoverB64 })
    })
    .then(r => r.json())
    .then(res => {
        if (res.image_b64) {
            setCoverArt(res.image_b64, res.width, res.height, res.size_kb);
            const savedPct = Math.round((1 - (res.size_kb / (res.original_size_kb || res.size_kb))) * 100);
            updateStatus(`⚡ Artwork optimized: ${res.width}x${res.height} JPEG, ${res.size_kb} KB (${savedPct > 0 ? '-' + savedPct + '%' : 'Clean'})!`);
        }
    })
    .catch(err => console.error('Error optimizing cover:', err));
}

function copyActiveCoverArt() {
    if (!currentCoverB64) return;
    fetch(currentCoverB64)
        .then(r => r.blob())
        .then(blob => {
            navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
            updateStatus("📋 Cover artwork copied to clipboard!");
        });
}

function exportActiveCoverArt() {
    if (!currentCoverB64) return;
    const a = document.createElement('a');
    a.href = currentCoverB64;
    a.download = `cover_art.jpg`;
    a.click();
}

function setupEventListeners() {
    document.getElementById('btnAddArtist').addEventListener('click', () => {
        markPanelDirty('artist');
        addArtistLine("");
    });
    document.getElementById('btnAddAlbumArtist').addEventListener('click', () => {
        markPanelDirty('album_artist');
        addAlbumArtistLine("");
    });
    document.getElementById('btnAddGenre').addEventListener('click', () => {
        markPanelDirty('genre');
        addGenreLine("");
    });

    const tagTitleEl = document.getElementById('tagTitle');
    if (tagTitleEl) tagTitleEl.addEventListener('input', () => markPanelDirty('title'));
    const tagAlbumEl = document.getElementById('tagAlbum');
    if (tagAlbumEl) tagAlbumEl.addEventListener('input', () => markPanelDirty('album'));
    const tagYearEl = document.getElementById('tagYear');
    if (tagYearEl) tagYearEl.addEventListener('input', () => markPanelDirty('year'));
    const tagTrackEl = document.getElementById('tagTrack');
    if (tagTrackEl) tagTrackEl.addEventListener('input', () => markPanelDirty('track'));
    const tagCommentEl = document.getElementById('tagComment');
    if (tagCommentEl) tagCommentEl.addEventListener('input', () => markPanelDirty('comment'));

    // Top Horizontal Toolbar Actions
    const btnUndo = document.getElementById('btnUndo');
    if (btnUndo) btnUndo.addEventListener('click', executeUndo);
    const btnRedo = document.getElementById('btnRedo');
    if (btnRedo) btnRedo.addEventListener('click', executeRedo);
    updateUndoRedoUI();
    updateSaveButtonUI();
    document.getElementById('btnSaveTags').addEventListener('click', saveManualTags);
    document.getElementById('btnFnToTag').addEventListener('click', fillTagsFromFilename);

    // Quick Field Capitalize Buttons (Title, Artist, Album Artist, Album)
    const btnFixTitleCapField = document.getElementById('btnFixTitleCapField');
    if (btnFixTitleCapField) {
        btnFixTitleCapField.addEventListener('click', () => executeFixCase('title'));
    }
    const btnFixArtistCapField = document.getElementById('btnFixArtistCapField');
    if (btnFixArtistCapField) {
        btnFixArtistCapField.addEventListener('click', () => executeFixCase('artist'));
    }
    const btnFixAlbumArtistCapField = document.getElementById('btnFixAlbumArtistCapField');
    if (btnFixAlbumArtistCapField) {
        btnFixAlbumArtistCapField.addEventListener('click', () => executeFixCase('album_artist'));
    }
    const btnFixAlbumCapField = document.getElementById('btnFixAlbumCapField');
    if (btnFixAlbumCapField) {
        btnFixAlbumCapField.addEventListener('click', () => executeFixCase('album'));
    }

    // Smart Fix Dropdown Menu & Quick Action
    const btnMagicFix = document.getElementById('btnMagicFix');
    if (btnMagicFix) {
        btnMagicFix.addEventListener('click', () => executeSmartFix('all'));
    }

    const btnMagicFixMenuToggle = document.getElementById('btnMagicFixMenuToggle');
    const magicFixSubmenu = document.getElementById('magicFixSubmenu');
    if (btnMagicFixMenuToggle && magicFixSubmenu) {
        btnMagicFixMenuToggle.addEventListener('click', (e) => {
            e.stopPropagation();
            magicFixSubmenu.classList.toggle('hidden');
        });

        document.querySelectorAll('.magic-action-option').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const magicAction = btn.getAttribute('data-magic-action');
                if (magicAction) {
                    executeSmartFix(magicAction);
                    magicFixSubmenu.classList.add('hidden');
                }
            });
        });

        document.addEventListener('click', (e) => {
            const magicGroup = document.getElementById('magicFixControlGroup');
            if (magicGroup && !magicGroup.contains(e.target)) {
                magicFixSubmenu.classList.add('hidden');
            }
        });
    }

    // Rename Files & Dropdown Submenu
    const btnRenameFiles = document.getElementById('btnRenameFiles');
    if (btnRenameFiles) {
        btnRenameFiles.addEventListener('click', () => executeRenameFiles());
    }

    const btnRenameMenuToggle = document.getElementById('btnRenameMenuToggle');
    const renameSubmenu = document.getElementById('renameSubmenu');
    if (btnRenameMenuToggle && renameSubmenu) {
        btnRenameMenuToggle.addEventListener('click', (e) => {
            e.stopPropagation();
            renameSubmenu.classList.toggle('hidden');
        });

        document.querySelectorAll('.rename-pattern-option').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const pattern = btn.getAttribute('data-pattern');
                if (pattern) {
                    setRenamePattern(pattern);
                    hideRenameSubmenu();
                }
            });
        });

        const btnRenameNow = document.getElementById('btnRenameNowFromMenu');
        if (btnRenameNow) {
            btnRenameNow.addEventListener('click', (e) => {
                e.stopPropagation();
                hideRenameSubmenu();
                executeRenameFiles();
            });
        }

        document.addEventListener('click', (e) => {
            const renameGroup = document.getElementById('renameControlGroup');
            if (renameGroup && !renameGroup.contains(e.target)) {
                hideRenameSubmenu();
            }
        });
    }

    const btnSpek = document.getElementById('btnSpek');
    if (btnSpek) btnSpek.addEventListener('click', openSpekFromSelected);

    const btnSetRadio = document.getElementById('btnSetRadio');
    if (btnSetRadio) btnSetRadio.addEventListener('click', setSelectedAsRadio);

    const btnOpenExtTagsLeft = document.getElementById('btnOpenExtTagsLeft');
    if (btnOpenExtTagsLeft) {
        btnOpenExtTagsLeft.addEventListener('click', () => {
            if (selectedTrackIndices.length > 0) {
                openExtendedTagsModal(selectedTrackIndices[0]);
            } else {
                updateStatus("⚠️ Please select a track from the table first.");
            }
        });
    }

    // File Adders
    const btnAddFiles = document.getElementById('btnAddFiles');
    if (btnAddFiles) {
        btnAddFiles.addEventListener('click', async () => {
            if (window.pywebview && window.pywebview.api && window.pywebview.api.open_files) {
                try {
                    const files = await window.pywebview.api.open_files();
                    if (files && files.length > 0) {
                        requestLoadTracks(files, false);
                    }
                } catch (err) {
                    console.error('Error in open_files:', err);
                    document.getElementById('audioFilesInput').click();
                }
            } else {
                document.getElementById('audioFilesInput').click();
            }
        });
    }

    const btnAddFolder = document.getElementById('btnAddFolder');
    if (btnAddFolder) {
        btnAddFolder.addEventListener('click', async () => {
            if (window.pywebview && window.pywebview.api && window.pywebview.api.open_folder) {
                try {
                    const folder = await window.pywebview.api.open_folder();
                    if (folder && folder.length > 0) {
                        requestLoadTracks(folder, false);
                    }
                } catch (err) {
                    console.error('Error in open_folder:', err);
                }
            }
        });
    }

    document.getElementById('audioFilesInput').addEventListener('change', (e) => {
        const files = Array.from(e.target.files).map(f => f.path || f.name);
        if (files.length > 0) {
            requestLoadTracks(files, false);
        }
    });

    // Column Chooser Popover Controls
    const btnToggleColumnsMenu = document.getElementById('btnToggleColumnsMenu');
    const columnChooserMenu = document.getElementById('columnChooserMenu');
    const btnCloseColumnsMenu = document.getElementById('btnCloseColumnsMenu');
    const btnResetColumns = document.getElementById('btnResetColumns');

    if (btnToggleColumnsMenu && columnChooserMenu) {
        btnToggleColumnsMenu.addEventListener('click', (e) => {
            e.stopPropagation();
            columnChooserMenu.classList.toggle('hidden');
        });

        if (btnCloseColumnsMenu) {
            btnCloseColumnsMenu.addEventListener('click', (e) => {
                e.stopPropagation();
                columnChooserMenu.classList.add('hidden');
            });
        }

        if (btnResetColumns) {
            btnResetColumns.addEventListener('click', (e) => {
                e.stopPropagation();
                tableColumns = DEFAULT_COLUMNS.map(c => ({ ...c }));
                saveColumnsConfig();
                renderTableHeader();
                renderTable();
                renderColumnCheckboxes();
                updateStatus("Table columns reset to default.");
            });
        }

        document.addEventListener('click', (e) => {
            const group = document.getElementById('columnMenuControlGroup');
            if (group && !group.contains(e.target)) {
                columnChooserMenu.classList.add('hidden');
            }
        });
    }

    document.getElementById('btnClearTable').addEventListener('click', () => {
        loadedTracks = [];
        selectedTrackIndices = [];
        renderTable();
        updateStatus("Table cleared");
    });

    document.getElementById('btnReplaceCover').addEventListener('click', triggerCoverPick);
    document.getElementById('coverBox').addEventListener('click', (e) => {
        if (e.button === 0) triggerCoverPick();
    });

    document.getElementById('coverFileInput').addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (file) {
            const reader = new FileReader();
            reader.onload = (evt) => {
                setCoverArt(evt.target.result);
            };
            reader.readAsDataURL(file);
        }
    });

    // Auto Tagger zones click handlers
    document.getElementById('radioDropZone').addEventListener('click', async () => {
        if (window.pywebview && window.pywebview.api && window.pywebview.api.open_files) {
            const files = await window.pywebview.api.open_files();
            if (files && files.length > 0) {
                handleAutoTaggerPaths(files, 'radio');
            }
        }
    });

    document.getElementById('targetDropZone').addEventListener('click', async () => {
        if (window.pywebview && window.pywebview.api && window.pywebview.api.open_files) {
            const files = await window.pywebview.api.open_files();
            if (files && files.length > 0) {
                handleAutoTaggerPaths(files, 'extended');
            }
        }
    });

    // Audio Player Controls & Seekbar
    const audio = document.getElementById('audioElement');
    const btnPlayPause = document.getElementById('btnPlayPause');
    const btnStop = document.getElementById('btnStop');
    const volumeSlider = document.getElementById('volumeSlider');
    const waveformContainer = document.getElementById('waveformContainer');

    btnPlayPause.addEventListener('click', togglePlayPause);
    btnStop.addEventListener('click', stopPlayer);

    let isSeekingWaveform = false;
    let dragSeekPct = null;

    const getWaveformPctFromClientX = (clientX) => {
        const rect = waveformContainer.getBoundingClientRect();
        if (!rect.width) return 0;
        return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    };

    const renderWaveformPreview = (pct) => {
        const progressEl = document.getElementById('waveformProgress');
        if (progressEl) progressEl.style.width = `${pct * 100}%`;
        if (Number.isFinite(audio.duration) && audio.duration > 0) {
            const curStr = formatTime(pct * audio.duration);
            const durStr = formatTime(audio.duration);
            document.getElementById('playerTime').innerText = `${curStr} / ${durStr}`;
        }
        drawWaveformCanvas(pct);
    };

    waveformContainer.addEventListener('mousedown', (e) => {
        if (!audio.src) return;
        isSeekingWaveform = true;
        dragSeekPct = getWaveformPctFromClientX(e.clientX);
        renderWaveformPreview(dragSeekPct);
    });

    window.addEventListener('mousemove', (e) => {
        if (isSeekingWaveform) {
            dragSeekPct = getWaveformPctFromClientX(e.clientX);
            renderWaveformPreview(dragSeekPct);
        }
    });

    window.addEventListener('mouseup', () => {
        if (isSeekingWaveform) {
            isSeekingWaveform = false;
            if (Number.isFinite(audio.duration) && audio.duration > 0 && dragSeekPct !== null) {
                audio.currentTime = dragSeekPct * audio.duration;
            }
            dragSeekPct = null;
            updateWaveformProgress();
        }
    });

    audio.addEventListener('timeupdate', () => {
        if (!isSeekingWaveform) {
            updateWaveformProgress();
        }
    });

    audio.addEventListener('loadedmetadata', () => {
        updateWaveformProgress();
    });

    audio.addEventListener('play', () => {
        document.getElementById('iconPlay').classList.add('hidden');
        document.getElementById('iconPause').classList.remove('hidden');
    });

    audio.addEventListener('pause', () => {
        document.getElementById('iconPlay').classList.remove('hidden');
        document.getElementById('iconPause').classList.add('hidden');
    });

    audio.addEventListener('error', () => {
        if (!audio.getAttribute('src')) return;
        document.getElementById('iconPlay').classList.remove('hidden');
        document.getElementById('iconPause').classList.add('hidden');
        updateStatus('⚠️ Audio playback error — try playing the track again.');
    });

    audio.addEventListener('ended', () => {
        document.getElementById('iconPlay').classList.remove('hidden');
        document.getElementById('iconPause').classList.add('hidden');
        drawWaveformCanvas(0);
        const progressEl = document.getElementById('waveformProgress');
        if (progressEl) progressEl.style.width = '0%';
    });

    let lastVolumeBeforeMute = 0.8;
    const btnVolumeMute = document.getElementById('btnVolumeMute');
    const iconVolumeHigh = document.getElementById('iconVolumeHigh');
    const iconVolumeMuted = document.getElementById('iconVolumeMuted');

    const updateVolumeUI = (val) => {
        val = Math.max(0, Math.min(100, val));
        audio.volume = val / 100;
        volumeSlider.value = val;
        volumeSlider.style.setProperty('--volume-pct', `${val}%`);
        volumeSlider.title = `Volume: ${Math.round(val)}%`;
        if (val === 0) {
            if (iconVolumeHigh) iconVolumeHigh.classList.add('hidden');
            if (iconVolumeMuted) iconVolumeMuted.classList.remove('hidden');
        } else {
            if (iconVolumeHigh) iconVolumeHigh.classList.remove('hidden');
            if (iconVolumeMuted) iconVolumeMuted.classList.add('hidden');
        }
    };

    volumeSlider.addEventListener('input', () => {
        const val = parseFloat(volumeSlider.value);
        updateVolumeUI(val);
        if (val > 0) {
            lastVolumeBeforeMute = val / 100;
        }
    });

    if (btnVolumeMute) {
        btnVolumeMute.addEventListener('click', () => {
            if (audio.volume > 0) {
                lastVolumeBeforeMute = audio.volume;
                updateVolumeUI(0);
            } else {
                updateVolumeUI(Math.round((lastVolumeBeforeMute || 0.8) * 100));
            }
        });
    }

    // Initialize Material You volume slider state
    updateVolumeUI(80);

    // Auto-Tagger Collapsible Toggle
    const btnToggleAutoTagger = document.getElementById('btnToggleAutoTagger');
    const autoTaggerBody = document.getElementById('autoTaggerBody');
    const iconToggleAutoTagger = document.getElementById('iconToggleAutoTagger');
    if (btnToggleAutoTagger && autoTaggerBody && iconToggleAutoTagger) {
        btnToggleAutoTagger.addEventListener('click', () => {
            autoTaggerBody.classList.toggle('collapsed');
            if (autoTaggerBody.classList.contains('collapsed')) {
                iconToggleAutoTagger.classList.remove('fa-chevron-up');
                iconToggleAutoTagger.classList.add('fa-chevron-down');
            } else {
                iconToggleAutoTagger.classList.remove('fa-chevron-down');
                iconToggleAutoTagger.classList.add('fa-chevron-up');
            }
        });
    }

    // Responsive Canvas Resize Listener
    window.addEventListener('resize', () => {
        initWaveformCanvas();
    });

    // Spek Modal Controls
    document.getElementById('btnCloseSpek').addEventListener('click', closeSpekModal);
    document.getElementById('spekPalette').addEventListener('change', (e) => {
        if (currentSpekTrack) {
            loadSpekSpectrogram(currentSpekTrack, e.target.value);
        }
    });
    document.getElementById('btnCopySpek').addEventListener('click', copySpekImage);
    document.getElementById('btnSaveSpek').addEventListener('click', saveSpekImage);

    // Draggable Panel Resizing
    setupPanelResize();
}

function setupPanelResize() {
    const splitter = document.getElementById('panelSplitter');
    const panel = document.querySelector('.tag-panel');
    if (!splitter || !panel) return;

    let isResizing = false;
    let startX = 0;
    let startWidth = 0;

    splitter.addEventListener('mousedown', (e) => {
        isResizing = true;
        startX = e.clientX;
        startWidth = panel.getBoundingClientRect().width;
        splitter.classList.add('is-resizing');
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';
        e.preventDefault();
    });

    window.addEventListener('mousemove', (e) => {
        if (!isResizing) return;
        const delta = e.clientX - startX;
        const newWidth = Math.min(600, Math.max(280, startWidth + delta));
        panel.style.width = `${newWidth}px`;
    });

    window.addEventListener('mouseup', () => {
        if (!isResizing) return;
        isResizing = false;
        splitter.classList.remove('is-resizing');
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        const finalWidth = Math.round(panel.getBoundingClientRect().width);
        appConfig.tag_panel_width = finalWidth;
        try {
            localStorage.setItem('timetag_panel_width', finalWidth.toString());
        } catch(e) {}
        fetch('/api/settings', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ tag_panel_width: finalWidth })
        }).catch(() => {});
    });
}

async function triggerCoverPick() {
    if (window.pywebview && window.pywebview.api && window.pywebview.api.open_image) {
        try {
            const imgPaths = await window.pywebview.api.open_image();
            if (imgPaths && imgPaths.length > 0) {
                loadCoverFromPath(imgPaths[0]);
                return;
            }
        } catch (err) {
            console.error('Error opening image:', err);
        }
    }
    document.getElementById('coverFileInput').click();
}

// Drag and Drop (External Files + Internal Table Tracks)
let currentHoverZone = 'table'; // 'table', 'radio', 'target', 'cover'

window.handleNativeDroppedFiles = function(paths) {
    console.log('window.handleNativeDroppedFiles received:', paths, 'zone:', currentHoverZone);
    if (!paths || paths.length === 0) return;

    if (currentHoverZone === 'radio') {
        currentHoverZone = 'table';
        handleAutoTaggerPaths(paths, 'radio');
        return;
    }

    if (currentHoverZone === 'target') {
        currentHoverZone = 'table';
        handleAutoTaggerPaths(paths, 'extended');
        return;
    }

    if (currentHoverZone === 'cover') {
        currentHoverZone = 'table';
        const img = paths.find(p => /\.(jpg|jpeg|png|webp)$/i.test(p));
        if (img) loadCoverFromPath(img);
        return;
    }

    // Default: Track Table
    const allImages = paths.every(p => /\.(jpg|jpeg|png|webp)$/i.test(p));
    if (allImages) {
        loadCoverFromPath(paths[0]);
        return;
    }

    const audioFiles = paths.filter(p => /\.(mp3|flac|wav|m4a|alac|aac|ogg|opus)$/i.test(p) || !/\.[a-zA-Z0-9]+$/.test(p));
    if (audioFiles.length > 0) {
        requestLoadTracks(audioFiles, true);
    }
};

window.handleBatchIncomingFiles = function(paths) {
    console.log('window.handleBatchIncomingFiles received batch:', paths);
    if (!paths || paths.length === 0) return;

    const audioFiles = paths.filter(p => /\.(mp3|flac|wav|m4a|alac|aac|ogg|opus)$/i.test(p) || !/\.[a-zA-Z0-9]+$/.test(p));
    if (audioFiles.length > 0) {
        requestLoadTracks(audioFiles, true);
        return;
    }

    const allImages = paths.every(p => /\.(jpg|jpeg|png|webp)$/i.test(p));
    if (allImages) {
        loadCoverFromPath(paths[0]);
    }
};

function setupDragAndDrop() {
    ['dragenter', 'dragover', 'drop'].forEach(eventType => {
        window.addEventListener(eventType, (e) => {
            e.preventDefault();
            if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
        }, false);
    });

    window.addEventListener('drop', async (e) => {
        if (draggedHeaderColId || isDraggingHeaderCol || draggedListColId) return;
        const isSpecificZone = e.target.closest('#tableCardDropArea, #coverBox, #radioDropZone, #targetDropZone');
        if (!isSpecificZone) {
            e.preventDefault();
            e.stopPropagation();
            await handleGlobalDrop(e, true);
        }
    });

    const tableCard = document.getElementById('tableCardDropArea');
    if (tableCard) {
        tableCard.addEventListener('dragenter', () => { 
            if (draggedHeaderColId || isDraggingHeaderCol) return;
            currentHoverZone = 'table'; 
            tableCard.classList.add('drag-over-table'); 
        });
        tableCard.addEventListener('dragover', (e) => { 
            if (draggedHeaderColId || isDraggingHeaderCol) return;
            e.preventDefault(); 
            currentHoverZone = 'table'; 
            tableCard.classList.add('drag-over-table'); 
        });
        tableCard.addEventListener('dragleave', () => { tableCard.classList.remove('drag-over-table'); });
        tableCard.addEventListener('drop', async (e) => {
            if (draggedHeaderColId || isDraggingHeaderCol || e.target.closest('#trackTableHead') || e.target.closest('#columnChooserMenu')) {
                return;
            }
            e.preventDefault();
            e.stopPropagation();
            tableCard.classList.remove('drag-over-table');
            await handleGlobalDrop(e, true);
        });
    }

    const coverBox = document.getElementById('coverBox');
    if (coverBox) {
        coverBox.addEventListener('dragenter', () => { currentHoverZone = 'cover'; coverBox.classList.add('border-blue-400', 'bg-slate-900'); });
        coverBox.addEventListener('dragover', (e) => { e.preventDefault(); currentHoverZone = 'cover'; coverBox.classList.add('border-blue-400', 'bg-slate-900'); });
        coverBox.addEventListener('dragleave', () => { coverBox.classList.remove('border-blue-400', 'bg-slate-900'); });
        coverBox.addEventListener('drop', async (e) => {
            e.preventDefault();
            e.stopPropagation();
            coverBox.classList.remove('border-blue-400', 'bg-slate-900');
            const handled = await handleImageDrop(e);
            if (handled) return;

            const paths = await resolveDroppedPaths(e);
            const img = paths.find(p => /\.(jpg|jpeg|png|webp)$/i.test(p));
            if (img) {
                loadCoverFromPath(img);
            }
        });
    }

    // Radio Drop Zone (Accepts External Files & Dragged Table Tracks)
    const radioZone = document.getElementById('radioDropZone');
    if (radioZone) {
        radioZone.addEventListener('dragenter', () => { currentHoverZone = 'radio'; radioZone.classList.add('drop-zone-active'); });
        radioZone.addEventListener('dragover', (e) => { e.preventDefault(); currentHoverZone = 'radio'; radioZone.classList.add('drop-zone-active'); });
        radioZone.addEventListener('dragleave', () => { radioZone.classList.remove('drop-zone-active'); });
        radioZone.addEventListener('drop', async (e) => {
            e.preventDefault();
            e.stopPropagation();
            radioZone.classList.remove('drop-zone-active');

            if (draggedTableTracks.length > 0) {
                const mp3Track = draggedTableTracks.find(t => t.filepath.toLowerCase().endsWith('.mp3'));
                if (mp3Track) {
                    radioFile = mp3Track.filepath;
                    document.getElementById('radioZoneTitle').innerText = `📻 ${mp3Track.artist_disp} - ${mp3Track.title}`;
                    document.getElementById('radioZoneHint').innerText = `Loaded: ${mp3Track.filename}`;
                    draggedTableTracks = [];
                    checkAutoProcess();
                    return;
                } else {
                    updateStatus("⚠️ Dragged track must be an MP3 to be Radio Edit Source.");
                    draggedTableTracks = [];
                    return;
                }
            }

            const paths = await resolveDroppedPaths(e);
            handleAutoTaggerPaths(paths, 'radio');
        });
    }

    // Extended Targets Drop Zone (Accepts External Files & Dragged Table Tracks)
    const targetZone = document.getElementById('targetDropZone');
    if (targetZone) {
        targetZone.addEventListener('dragenter', () => { currentHoverZone = 'target'; targetZone.classList.add('drop-zone-active'); });
        targetZone.addEventListener('dragover', (e) => { e.preventDefault(); currentHoverZone = 'target'; targetZone.classList.add('drop-zone-active'); });
        targetZone.addEventListener('dragleave', () => { targetZone.classList.remove('drop-zone-active'); });
        targetZone.addEventListener('drop', async (e) => {
            e.preventDefault();
            e.stopPropagation();
            targetZone.classList.remove('drop-zone-active');

            if (draggedTableTracks.length > 0) {
                extendedFiles = draggedTableTracks.map(t => t.filepath);
                document.getElementById('targetZoneTitle').innerText = `🎵 ${extendedFiles.length} Extended Target File(s)`;
                document.getElementById('targetZoneHint').innerText = `${extendedFiles.length} target(s) queued from table`;
                draggedTableTracks = [];
                checkAutoProcess();
                return;
            }

            const paths = await resolveDroppedPaths(e);
            handleAutoTaggerPaths(paths, 'extended');
        });
    }

    // Support pasting artwork directly from clipboard (e.g. copied from Chrome / web)
    window.addEventListener('paste', async (e) => {
        if (document.activeElement && (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA')) {
            return;
        }
        if (e.clipboardData) {
            const handled = await handleImageDrop(e);
            if (handled) {
                e.preventDefault();
                e.stopPropagation();
            }
        }
    });
}

async function resolveDroppedPaths(e) {
    if (window.chrome && window.chrome.webview && window.chrome.webview.postMessageWithAdditionalObjects) {
        try {
            if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                window.chrome.webview.postMessageWithAdditionalObjects('FilesDropped', e.dataTransfer.files);
                for (let i = 0; i < 10; i++) {
                    await new Promise(r => setTimeout(r, 25));
                    if (window.pywebview && window.pywebview.api && window.pywebview.api.get_dropped_paths) {
                        const paths = await window.pywebview.api.get_dropped_paths();
                        if (paths && paths.length > 0) return paths;
                    }
                }
            }
        } catch (err) {
            console.error('Error resolving native dropped paths:', err);
        }
    }
    return extractDroppedFilePaths(e.dataTransfer);
}

function loadCoverFromPath(filepath) {
    fetch('/api/image_to_b64', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filepath })
    })
    .then(r => r.json())
    .then(res => {
        if (res.image_b64) {
            setCoverArt(res.image_b64);
        }
    })
    .catch(err => console.error('Error converting image to b64:', err));
}

function extractDroppedFilePaths(dataTransfer) {
    if (!dataTransfer || !dataTransfer.files) return [];
    return Array.from(dataTransfer.files).map(f => {
        let p = f.pywebviewFullPath || f.path || f.name;
        if (p && p.startsWith('file:///')) {
            p = decodeURIComponent(p.replace(/^file:\/\/\/?/, ''));
        }
        return p;
    }).filter(Boolean);
}

async function handleGlobalDrop(e, clearBefore = true) {
    // 1. Check if dropped item is an image from web/Chrome tab/clipboard
    const handled = await handleImageDrop(e);
    if (handled) return;

    // 2. Handle native dropped audio files or images
    const files = await resolveDroppedPaths(e);
    if (files && files.length > 0) {
        const allImages = files.every(p => /\.(jpg|jpeg|png|webp)$/i.test(p));
        if (allImages) {
            loadCoverFromPath(files[0]);
            return;
        }
        const audioFiles = files.filter(p => /\.(mp3|flac|wav|m4a|alac|aac|ogg|opus)$/i.test(p) || !/\.[a-zA-Z0-9]+$/.test(p));
        if (audioFiles.length > 0) {
            requestLoadTracks(audioFiles, clearBefore);
            return;
        }
    }
}

function extractImageSourceFromDataTransfer(dt) {
    if (!dt) return null;

    // 1. Direct file drop (local files or virtual image files)
    if (dt.files && dt.files.length > 0) {
        for (let i = 0; i < dt.files.length; i++) {
            const f = dt.files[i];
            if ((f.type && f.type.startsWith('image/')) || /\.(jpg|jpeg|png|webp|gif|avif)$/i.test(f.name || '')) {
                return { type: 'file', file: f };
            }
        }
    }

    // 2. DataTransfer items (image blobs from drag or clipboard)
    if (dt.items && dt.items.length > 0) {
        for (let i = 0; i < dt.items.length; i++) {
            const item = dt.items[i];
            if (item.kind === 'file' && item.type.startsWith('image/')) {
                const f = item.getAsFile();
                if (f) return { type: 'file', file: f };
            }
        }
    }

    // 3. HTML snippet (dragging image element directly from Chrome tabs, Discogs, Google Images, etc.)
    const htmlData = dt.getData('text/html');
    if (htmlData) {
        try {
            const parser = new DOMParser();
            const doc = parser.parseFromString(htmlData, 'text/html');

            // Handle Google Images full-res source URL in <a> tag (imgurl query param)
            const googleLink = doc.querySelector('a[href*="imgurl="]');
            if (googleLink) {
                const match = googleLink.href.match(/[?&]imgurl=([^&]+)/);
                if (match && match[1]) {
                    const decoded = decodeURIComponent(match[1]);
                    if (/^https?:\/\//i.test(decoded)) {
                        return { type: 'url', url: decoded };
                    }
                }
            }

            const img = doc.querySelector('img');
            if (img) {
                const candidates = [
                    img.getAttribute('src'),
                    img.getAttribute('data-src'),
                    img.getAttribute('data-original'),
                    img.getAttribute('data-lazy-src')
                ].filter(Boolean);

                for (let c of candidates) {
                    c = c.replace(/&amp;/g, '&').trim();
                    if (c.startsWith('data:image/')) {
                        return { type: 'dataUrl', dataUrl: c };
                    }
                    if (/^https?:\/\//i.test(c)) {
                        return { type: 'url', url: c };
                    }
                    if (c.startsWith('//')) {
                        return { type: 'url', url: 'https:' + c };
                    }
                }

                const srcset = img.getAttribute('srcset');
                if (srcset) {
                    const parts = srcset.split(',').map(s => s.trim().split(/\s+/)[0]).filter(Boolean);
                    if (parts.length > 0) {
                        const highest = parts[parts.length - 1];
                        if (/^https?:\/\//i.test(highest)) return { type: 'url', url: highest };
                        if (highest.startsWith('//')) return { type: 'url', url: 'https:' + highest };
                    }
                }
            }
        } catch (e) {
            console.warn('DOMParser failed on dropped HTML:', e);
        }

        // Regex fallbacks
        const dataUrlMatch = htmlData.match(/src=["'](data:image\/[^"']+)["']/i);
        if (dataUrlMatch && dataUrlMatch[1]) {
            return { type: 'dataUrl', dataUrl: dataUrlMatch[1] };
        }
        const urlMatch = htmlData.match(/src=["'](https?:\/\/[^"']+)["']/i);
        if (urlMatch && urlMatch[1]) {
            return { type: 'url', url: urlMatch[1].replace(/&amp;/g, '&') };
        }
    }

    // 4. text/uri-list
    const uriList = dt.getData('text/uri-list');
    if (uriList) {
        const lines = uriList.split(/[\r\n]+/).map(s => s.trim()).filter(s => s && !s.startsWith('#'));
        for (const line of lines) {
            if (line.startsWith('data:image/')) return { type: 'dataUrl', dataUrl: line };
            if (/^https?:\/\//i.test(line)) return { type: 'url', url: line };
        }
    }

    // 5. text/plain
    const textData = dt.getData('text/plain');
    if (textData) {
        const trimmed = textData.trim();
        if (trimmed.startsWith('data:image/')) {
            return { type: 'dataUrl', dataUrl: trimmed };
        }
        if (/^https?:\/\//i.test(trimmed)) {
            if (trimmed.includes('imgurl=')) {
                const match = trimmed.match(/[?&]imgurl=([^&]+)/);
                if (match && match[1]) {
                    const decoded = decodeURIComponent(match[1]);
                    if (/^https?:\/\//i.test(decoded)) return { type: 'url', url: decoded };
                }
            }
            return { type: 'url', url: trimmed };
        }
    }

    return null;
}

async function handleImageDrop(e) {
    const dt = e.dataTransfer || e.clipboardData;
    if (!dt) return false;

    const extracted = extractImageSourceFromDataTransfer(dt);
    if (!extracted) return false;

    if (extracted.type === 'file') {
        const f = extracted.file;
        if (f.pywebviewFullPath && /\.(jpg|jpeg|png|webp)$/i.test(f.pywebviewFullPath)) {
            loadCoverFromPath(f.pywebviewFullPath);
            return true;
        }
        const reader = new FileReader();
        reader.onload = (evt) => {
            optimizeAndSetCover(evt.target.result);
        };
        reader.readAsDataURL(f);
        return true;
    }

    if (extracted.type === 'dataUrl') {
        optimizeAndSetCover(extracted.dataUrl);
        return true;
    }

    if (extracted.type === 'url') {
        return await loadCoverFromUrl(extracted.url);
    }

    return false;
}

async function loadCoverFromUrl(url) {
    if (!url) return false;
    if (url.startsWith('data:image/')) {
        optimizeAndSetCover(url);
        return true;
    }

    updateStatus("🌐 Downloading artwork from web...");
    try {
        const resp = await fetch('/api/fetch_cover_url', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url })
        });
        const res = await resp.json();
        if (res.image_b64) {
            setCoverArt(res.image_b64);
            updateStatus(`🖼️ Artwork downloaded from web & optimized (${res.size_kb} KB)`);
            return true;
        } else {
            console.warn('Backend image fetch warning:', res.error);
            updateStatus(`⚠️ Could not download artwork: ${res.error || 'Unknown error'}`);
            fetchImageAsDataURL(url);
            return false;
        }
    } catch (err) {
        console.error('Error fetching cover from backend:', err);
        fetchImageAsDataURL(url);
        return false;
    }
}

async function optimizeAndSetCover(b64DataUrl) {
    if (!b64DataUrl) return;
    try {
        const resp = await fetch('/api/optimize_cover', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ cover_b64: b64DataUrl })
        });
        const res = await resp.json();
        if (res.image_b64) {
            setCoverArt(res.image_b64);
            return;
        }
    } catch (e) {
        console.error('Error optimizing cover:', e);
    }
    setCoverArt(b64DataUrl);
}

function fetchImageAsDataURL(url) {
    fetch(url)
        .then(r => r.blob())
        .then(blob => {
            const reader = new FileReader();
            reader.onload = (e) => optimizeAndSetCover(e.target.result);
            reader.readAsDataURL(blob);
        })
        .catch(err => {
            console.log('Image fetch error:', err);
            updateStatus('⚠️ Failed to load artwork from URL (CORS restricted by source site)');
        });
}

function updateTagPanelBlurredBg(coverB64 = null) {
    const panel = document.querySelector('.tag-panel');
    const blurredBg = document.getElementById('tagPanelBlurredBg');
    const blurredImg = document.getElementById('tagPanelBlurredImg');
    if (!panel || !blurredBg || !blurredImg) return;

    const isEnabled = appConfig.blurred_artwork_bg !== false;
    const coverToUse = coverB64 !== null ? coverB64 : currentCoverB64;

    if (isEnabled && coverToUse && coverToUse.length > 50) {
        blurredImg.style.backgroundImage = `url("${coverToUse}")`;
        
        // Dynamically calibrate ambient aura based on user intensity setting (20% - 100%)
        const rawIntensity = appConfig.ambient_intensity !== undefined ? appConfig.ambient_intensity : 75;
        const intensity = Math.max(20, Math.min(100, parseInt(rawIntensity, 10))) / 100;
        
        panel.style.setProperty('--ambient-opacity', (0.40 + intensity * 0.55).toFixed(2));
        panel.style.setProperty('--ambient-brightness', (0.60 + intensity * 0.40).toFixed(2));
        panel.style.setProperty('--ambient-saturate', `${Math.round(130 + intensity * 80)}%`);
        panel.style.setProperty('--ambient-overlay-top', (0.70 - intensity * 0.35).toFixed(2));
        panel.style.setProperty('--ambient-overlay-mid', (0.85 - intensity * 0.18).toFixed(2));
        
        panel.classList.add('has-blurred-bg');
    } else {
        panel.classList.remove('has-blurred-bg');
        setTimeout(() => {
            if (!panel.classList.contains('has-blurred-bg')) {
                blurredImg.style.backgroundImage = '';
            }
        }, 500);
    }
    updatePlayerBlurredBg();
}

function updatePlayerBlurredBg(coverB64 = null) {
    const playerBar = document.querySelector('.waveform-player-bar');
    const blurredBg = document.getElementById('playerBlurredBg');
    const blurredImg = document.getElementById('playerBlurredImg');
    if (!playerBar || !blurredBg || !blurredImg) return;

    const isEnabled = appConfig.blurred_artwork_bg !== false;
    const coverToUse = coverB64 !== null ? coverB64 : (currentPlayingCoverB64 || currentCoverB64);

    if (isEnabled && coverToUse && coverToUse.length > 50) {
        blurredImg.style.backgroundImage = `url("${coverToUse}")`;
        
        const rawIntensity = appConfig.ambient_intensity !== undefined ? appConfig.ambient_intensity : 75;
        const intensity = Math.max(20, Math.min(100, parseInt(rawIntensity, 10))) / 100;
        
        playerBar.style.setProperty('--ambient-opacity', (0.45 + intensity * 0.50).toFixed(2));
        playerBar.style.setProperty('--ambient-brightness', (0.65 + intensity * 0.40).toFixed(2));
        playerBar.style.setProperty('--ambient-saturate', `${Math.round(130 + intensity * 80)}%`);
        
        playerBar.classList.add('has-blurred-bg');
    } else {
        playerBar.classList.remove('has-blurred-bg');
        setTimeout(() => {
            if (!playerBar.classList.contains('has-blurred-bg')) {
                blurredImg.style.backgroundImage = '';
            }
        }, 500);
    }

    // Material You 2.0 Dynamic Theming
    updatePlayerMaterialTheme(coverToUse);
}

// =========================================================================
// MATERIAL YOU 2.0 DYNAMIC THEMING ENGINE FOR MINI PLAYER
// =========================================================================

function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let h = 0, s = 0, l = (max + min) / 2;
    if (max !== min) {
        const d = max - min;
        s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
        switch (max) {
            case r: h = (g - b) / d + (g < b ? 6 : 0); break;
            case g: h = (b - r) / d + 2; break;
            case b: h = (r - g) / d + 4; break;
        }
        h /= 6;
    }
    return [h, s, l];
}

function hslToRgb(h, s, l) {
    let r, g, b;
    if (s === 0) {
        r = g = b = l;
    } else {
        const hue2rgb = (p, q, t) => {
            if (t < 0) t += 1;
            if (t > 1) t -= 1;
            if (t < 1/6) return p + (q - p) * 6 * t;
            if (t < 1/2) return q;
            if (t < 2/3) return p + (q - p) * (2/3 - t) * 6;
            return p;
        };
        const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
        const p = 2 * l - q;
        r = hue2rgb(p, q, h + 1/3);
        g = hue2rgb(p, q, h);
        b = hue2rgb(p, q, h - 1/3);
    }
    return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
}

function rgbToHex(r, g, b) {
    const toHex = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
    return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function generateMaterialTokens(rawR, rawG, rawB) {
    const [h, s, l] = rgbToHsl(rawR, rawG, rawB);

    // Boost saturation and ensure lightness is ideal for dark theme UI
    const isGrayscale = s < 0.12;
    const targetS = isGrayscale ? s : Math.max(0.65, Math.min(0.95, s * 1.15));
    // For dark mode buttons and waveforms, lightness between 0.50 and 0.60 is punchy and readable
    const targetL = isGrayscale ? Math.max(0.55, l) : Math.max(0.48, Math.min(0.60, l * 1.05));

    const [accentR, accentG, accentB] = hslToRgb(h, targetS, targetL);
    const accentHex = rgbToHex(accentR, accentG, accentB);

    // Lighter highlight for gradient top and borders (L + 14%)
    const lightL = Math.min(0.85, targetL + 0.14);
    const [lightR, lightG, lightB] = hslToRgb(h, targetS, lightL);
    const accentLightHex = rgbToHex(lightR, lightG, lightB);

    // Calculate perceived relative luminance for text/icon contrast
    const luminance = (0.299 * accentR + 0.587 * accentG + 0.114 * accentB) / 255;
    const onAccent = luminance > 0.65 ? '#090d16' : '#ffffff';

    // Unplayed bar color: translucent frosted glass (lets ambient blurred artwork glow through)
    const unplayedHex = 'rgba(255, 255, 255, 0.18)';

    return {
        accentHex,
        accentLightHex,
        unplayedHex,
        onAccent,
        accentGlow: `rgba(${accentR}, ${accentG}, ${accentB}, 0.45)`,
        accentGlowSubtle: `rgba(${accentR}, ${accentG}, ${accentB}, 0.22)`,
        accentOverlay: `rgba(${accentR}, ${accentG}, ${accentB}, 0.22)`,
        border: `rgba(${accentR}, ${accentG}, ${accentB}, 0.35)`
    };
}

function extractMaterialPaletteFromImage(imageSrc, callback) {
    if (!imageSrc || imageSrc.length < 50) {
        if (callback) callback(null);
        return;
    }

    const img = new Image();
    img.crossOrigin = 'Anonymous';
    img.onload = () => {
        try {
            const canvas = document.createElement('canvas');
            const sampleSize = 32;
            canvas.width = sampleSize;
            canvas.height = sampleSize;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (!ctx) {
                if (callback) callback(null);
                return;
            }

            ctx.drawImage(img, 0, 0, sampleSize, sampleSize);
            const imgData = ctx.getImageData(0, 0, sampleSize, sampleSize).data;

            let bestColor = null;
            let bestScore = -1;
            let fallbackR = 0, fallbackG = 0, fallbackB = 0, totalValid = 0;
            const buckets = new Map();

            for (let i = 0; i < imgData.length; i += 4) {
                const a = imgData[i + 3];
                if (a < 128) continue;

                const r = imgData[i];
                const g = imgData[i + 1];
                const b = imgData[i + 2];

                const [h, s, l] = rgbToHsl(r, g, b);

                fallbackR += r;
                fallbackG += g;
                fallbackB += b;
                totalValid++;

                // Skip near blacks (l < 0.12) or washed-out whites (l > 0.90 && s < 0.15)
                if (l < 0.12 || (l > 0.90 && s < 0.15)) continue;

                const qr = Math.round(r / 16) * 16;
                const qg = Math.round(g / 16) * 16;
                const qb = Math.round(b / 16) * 16;
                const key = `${qr},${qg},${qb}`;

                const lightnessFitness = 1 - Math.abs(l - 0.52) * 1.5;
                const vibrancyWeight = (s * 2.5 + 0.25) * Math.max(0.15, lightnessFitness);

                if (!buckets.has(key)) {
                    buckets.set(key, { r: qr, g: qg, b: qb, s, l, count: 0, score: 0 });
                }
                const bObj = buckets.get(key);
                bObj.count++;
                bObj.score += vibrancyWeight;
            }

            for (const bObj of buckets.values()) {
                const finalScore = bObj.score * Math.log10(bObj.count + 2);
                if (finalScore > bestScore) {
                    bestScore = finalScore;
                    bestColor = bObj;
                }
            }

            let targetR = 59, targetG = 130, targetB = 246; // Fallback Material Blue
            if (bestColor) {
                targetR = bestColor.r;
                targetG = bestColor.g;
                targetB = bestColor.b;
            } else if (totalValid > 0) {
                targetR = Math.round(fallbackR / totalValid);
                targetG = Math.round(fallbackG / totalValid);
                targetB = Math.round(fallbackB / totalValid);
            }

            const palette = generateMaterialTokens(targetR, targetG, targetB);
            if (callback) callback(palette);
        } catch (err) {
            console.warn('[Material You] Failed to extract palette:', err);
            if (callback) callback(null);
        }
    };
    img.onerror = () => {
        if (callback) callback(null);
    };
    img.src = imageSrc;
}

function applyPlayerTheme(palette) {
    currentPlayerTheme = palette;
    const playerBar = document.querySelector('.waveform-player-bar');
    if (!playerBar) return;

    if (palette) {
        playerBar.style.setProperty('--player-accent', palette.accentHex);
        playerBar.style.setProperty('--player-accent-light', palette.accentLightHex);
        playerBar.style.setProperty('--player-accent-glow', palette.accentGlow);
        playerBar.style.setProperty('--player-accent-glow-subtle', palette.accentGlowSubtle);
        playerBar.style.setProperty('--player-accent-overlay', palette.accentOverlay);
        playerBar.style.setProperty('--player-on-accent', palette.onAccent);
        playerBar.style.setProperty('--player-border', palette.border);
        playerBar.classList.add('has-dynamic-theme');
    } else {
        playerBar.style.removeProperty('--player-accent');
        playerBar.style.removeProperty('--player-accent-light');
        playerBar.style.removeProperty('--player-accent-glow');
        playerBar.style.removeProperty('--player-accent-glow-subtle');
        playerBar.style.removeProperty('--player-accent-overlay');
        playerBar.style.removeProperty('--player-on-accent');
        playerBar.style.removeProperty('--player-border');
        playerBar.classList.remove('has-dynamic-theme');
    }

    const audio = document.getElementById('audioElement');
    const pct = (audio && audio.duration) ? (audio.currentTime / audio.duration) : 0;
    drawWaveformCanvas(pct);
}

function updatePlayerMaterialTheme(coverB64 = null) {
    const isDynamicEnabled = appConfig.dynamic_player_theme !== false;
    if (!isDynamicEnabled) {
        applyPlayerTheme(null);
        return;
    }
    const coverToUse = coverB64 !== null ? coverB64 : (currentPlayingCoverB64 || currentCoverB64);
    if (!coverToUse || coverToUse.length < 50) {
        applyPlayerTheme(null);
        return;
    }
    extractMaterialPaletteFromImage(coverToUse, (palette) => {
        applyPlayerTheme(palette);
    });
}

function displayCoverArtInPanel(dataUrl, explicitW = null, explicitH = null, explicitKb = null) {
    const img = document.getElementById('coverPreview');
    const placeholder = document.getElementById('coverPlaceholder');
    img.src = dataUrl;
    img.classList.remove('hidden');
    placeholder.classList.add('hidden');

    const approxKb = explicitKb || Math.round(dataUrl.length * 0.75 / 1024);
    const badge = document.getElementById('coverInfoBadge');

    const updateBadge = (w, h) => {
        if (!badge) return;
        if (w && h) {
            badge.innerText = `${w}×${h} • JPEG ~${approxKb} KB`;
            badge.title = `Resolution: ${w}×${h} px | Format: JPEG | Size: ~${approxKb} KB`;
        } else {
            badge.innerText = `JPEG ~${approxKb} KB`;
            badge.title = `Format: JPEG | Size: ~${approxKb} KB`;
        }
    };

    if (explicitW && explicitH) {
        updateBadge(explicitW, explicitH);
    } else if (img.complete && img.naturalWidth) {
        updateBadge(img.naturalWidth, img.naturalHeight);
    } else {
        img.onload = () => {
            updateBadge(img.naturalWidth, img.naturalHeight);
        };
    }
    updateTagPanelBlurredBg(dataUrl);
}

function setCoverArt(dataUrl, explicitW = null, explicitH = null, explicitKb = null) {
    currentCoverB64 = dataUrl;
    updateSaveButtonUI();
    displayCoverArtInPanel(dataUrl, explicitW, explicitH, explicitKb);

    const img = document.getElementById('coverPreview');
    const approxKb = explicitKb || Math.round(dataUrl.length * 0.75 / 1024);

    selectedTrackIndices.forEach(idx => {
        if (loadedTracks[idx]) {
            loadedTracks[idx].cover_b64 = dataUrl;
            loadedTracks[idx].cover_size_kb = approxKb;
            if (explicitW && explicitH) {
                loadedTracks[idx].cover_width = explicitW;
                loadedTracks[idx].cover_height = explicitH;
            } else if (img && img.naturalWidth && img.naturalHeight) {
                loadedTracks[idx].cover_width = img.naturalWidth;
                loadedTracks[idx].cover_height = img.naturalHeight;
            }
        }
    });
    renderTable();
    updateStatus("🖼️ Cover artwork updated");
}

function setCoverPlaceholder() {
    currentCoverB64 = null;
    document.getElementById('coverPreview').classList.add('hidden');
    document.getElementById('coverPlaceholder').classList.remove('hidden');
    const badge = document.getElementById('coverInfoBadge');
    if (badge) {
        badge.innerText = `JPEG < 700KB`;
        badge.title = `Max 1400×1400 JPEG < 700KB`;
    }
    updateTagPanelBlurredBg(null);
}

// Dynamic Artist & Genre Inputs with Standard Autocomplete Support
function addArtistLine(val = "") {
    const container = document.getElementById('artistInputsContainer');
    const row = document.createElement('div');
    row.className = 'flex gap-1 items-center w-full min-w-0';

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'input-m3 artist-input-field flex-1 min-w-0';
    input.placeholder = 'Enter artist name...';
    input.value = val;
    input.addEventListener('input', () => markPanelDirty('artist'));

    const btnDel = document.createElement('button');
    btnDel.type = 'button';
    btnDel.tabIndex = -1;
    btnDel.className = 'btn btn-del';
    btnDel.innerHTML = '<i class="fa-solid fa-minus"></i>';
    btnDel.onclick = () => {
        markPanelDirty('artist');
        if (container.children.length > 1) row.remove();
        else input.value = '';
    };

    input.addEventListener('keydown', (e) => {
        if (e.ctrlKey || e.metaKey) {
            if (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd') {
                e.preventDefault();
                const newRow = addArtistLine("");
                const nextInput = newRow ? newRow.querySelector('input') : null;
                if (nextInput) nextInput.focus();
            } else if (e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract') {
                e.preventDefault();
                if (container.children.length > 1) {
                    const prevRow = row.previousElementSibling || row.nextElementSibling;
                    row.remove();
                    if (prevRow) {
                        const prevInput = prevRow.querySelector('input');
                        if (prevInput) prevInput.focus();
                    }
                } else {
                    input.value = '';
                }
            }
        }
    });

    row.appendChild(input);
    row.appendChild(btnDel);
    container.appendChild(row);
    return row;
}

// --- Cool Modern Autocomplete Component ---
let activeCoolAutocomplete = null;

function closeAllAutocomplete() {
    if (activeCoolAutocomplete) {
        activeCoolAutocomplete.close();
        activeCoolAutocomplete = null;
    }
}

// Global outside-click dismisser
document.addEventListener('pointerdown', (e) => {
    if (activeCoolAutocomplete && !activeCoolAutocomplete.containsTarget(e.target)) {
        closeAllAutocomplete();
    }
});

const GENRE_METADATA_MAP = {
    "alternative": { icon: "fa-guitar", color: "chip-amber", code: "AlternativeIndie" },
    "alternative - indie": { icon: "fa-guitar", color: "chip-amber", code: "AlternativeIndie" },
    "balli di gruppo": { icon: "fa-people-group", color: "chip-yellow", code: "BalliGruppo" },
    "big room": { icon: "fa-bolt", color: "chip-orange", code: "BigRoom" },
    "bootleg": { icon: "fa-skull-crossbones", color: "chip-red", code: "Bootleg" },
    "bootmash": { icon: "fa-bolt", color: "chip-fuchsia", code: "BootMash" },
    "bounce": { icon: "fa-arrow-trend-up", color: "chip-emerald", code: "Bounce" },
    "chill": { icon: "fa-couch", color: "chip-teal", code: "Chill" },
    "chillout": { icon: "fa-couch", color: "chip-teal", code: "Chill" },
    "club": { icon: "fa-champagne-glasses", color: "chip-indigo", code: "Club" },
    "dance": { icon: "fa-compact-disc", color: "chip-cyan", code: "Dance" },
    "dancehall": { icon: "fa-radio", color: "chip-yellow", code: "Dancehall" },
    "deep house": { icon: "fa-water", color: "chip-blue", code: "DeepHouse" },
    "disco": { icon: "fa-compact-disc", color: "chip-amber", code: "Disco" },
    "discover weekly": { icon: "fa-calendar-week", color: "chip-purple", code: "DiscoverWeekly" },
    "drum & bass": { icon: "fa-drum", color: "chip-violet", code: "DnB" },
    "dubstep": { icon: "fa-wave-square", color: "chip-violet", code: "Dubstep" },
    "edm": { icon: "fa-bolt-lightning", color: "chip-blue", code: "EDM" },
    "electro": { icon: "fa-plug-circle-bolt", color: "chip-yellow", code: "Electro" },
    "electro house": { icon: "fa-bolt-lightning", color: "chip-indigo", code: "ElectroHouse" },
    "electronic": { icon: "fa-compact-disc", color: "chip-cyan", code: "Electronic" },
    "essential": { icon: "fa-star", color: "chip-amber", code: "Essential" },
    "eurodance": { icon: "fa-globe-europe", color: "chip-teal", code: "Eurodance" },
    "future house": { icon: "fa-rocket", color: "chip-blue", code: "FutureHouse" },
    "future rave": { icon: "fa-fire-flame-curved", color: "chip-pink", code: "FutureRave" },
    "hardstyle": { icon: "fa-hand-fist", color: "chip-red", code: "Hardstyle" },
    "hardcore": { icon: "fa-skull", color: "chip-rose", code: "Hardcore" },
    "hard techno": { icon: "fa-hammer", color: "chip-rose", code: "HardTechno" },
    "hi-nrg": { icon: "fa-battery-full", color: "chip-rose", code: "HiNRG" },
    "house": { icon: "fa-house-chimney", color: "chip-sky", code: "House" },
    "ignoranza": { icon: "fa-face-laugh-squint", color: "chip-red", code: "Ignoranza" },
    "indie dance": { icon: "fa-guitar", color: "chip-amber", code: "IndieDance" },
    "italian": { icon: "fa-pizza-slice", color: "chip-green", code: "Italian" },
    "italian trap": { icon: "fa-microphone-lines", color: "chip-lime", code: "ItalianTrap" },
    "italo dance": { icon: "fa-compact-disc", color: "chip-green", code: "ItaloDance" },
    "mainstage": { icon: "fa-tower-broadcast", color: "chip-blue", code: "Mainstage" },
    "mainstream": { icon: "fa-chart-line", color: "chip-blue", code: "Mainstream" },
    "mashup": { icon: "fa-shuffle", color: "chip-fuchsia", code: "Mashup" },
    "melodic house & techno": { icon: "fa-record-vinyl", color: "chip-indigo", code: "MelodicTech" },
    "minimal": { icon: "fa-sliders", color: "chip-slate", code: "Minimal" },
    "minimal / deep tech": { icon: "fa-sliders", color: "chip-slate", code: "Minimal" },
    "monstercat": { icon: "fa-cat", color: "chip-cyan", code: "Monstercat" },
    "moombahton": { icon: "fa-drum", color: "chip-amber", code: "Moombahton" },
    "ncs": { icon: "fa-circle-play", color: "chip-emerald", code: "NCS" },
    "nu-disco / disco": { icon: "fa-compact-disc", color: "chip-amber", code: "Disco" },
    "ost": { icon: "fa-film", color: "chip-orange", code: "OST" },
    "pop": { icon: "fa-heart", color: "chip-pink", code: "Pop" },
    "pre": { icon: "fa-forward-step", color: "chip-indigo", code: "Pre" },
    "progressive house": { icon: "fa-forward", color: "chip-blue", code: "ProgHouse" },
    "psy-trance": { icon: "fa-eye", color: "chip-purple", code: "PsyTrance" },
    "r&b": { icon: "fa-music", color: "chip-pink", code: "RnB" },
    "rap - hiphop": { icon: "fa-headphones", color: "chip-yellow", code: "Rap-HipHop" },
    "rap / hip-hop": { icon: "fa-headphones", color: "chip-yellow", code: "Rap-HipHop" },
    "reggaeton": { icon: "fa-fire", color: "chip-orange", code: "Reggaeton" },
    "remix+": { icon: "fa-rotate", color: "chip-lime", code: "Remix+" },
    "remix": { icon: "fa-rotate", color: "chip-lime", code: "Remix" },
    "revival": { icon: "fa-clock-rotate-left", color: "chip-amber", code: "Revival" },
    "rock": { icon: "fa-hand-back-fist", color: "chip-rose", code: "Rock" },
    "slap house": { icon: "fa-hand-sparkles", color: "chip-purple", code: "SlapHouse" },
    "tech house": { icon: "fa-sliders", color: "chip-sky", code: "TechHouse" },
    "techno": { icon: "fa-gear", color: "chip-rose", code: "Techno" },
    "techno (peak time / driving)": { icon: "fa-gauge-high", color: "chip-rose", code: "PeakTechno" },
    "techno (raw / deep / hypnotic)": { icon: "fa-fingerprint", color: "chip-purple", code: "DeepTechno" },
    "trance": { icon: "fa-wind", color: "chip-cyan", code: "Trance" },
    "trap": { icon: "fa-microphone-lines", color: "chip-lime", code: "Trap" },
    "trash": { icon: "fa-dumpster-fire", color: "chip-red", code: "Trash" },
    "tropical": { icon: "fa-sun", color: "chip-teal", code: "Tropical" },
    "uk garage / bassline": { icon: "fa-gauge-high", color: "chip-emerald", code: "UKG" }
};

function getGenreItemMeta(genreName) {
    const lower = String(genreName).toLowerCase().trim();
    if (GENRE_METADATA_MAP[lower]) {
        return GENRE_METADATA_MAP[lower];
    }
    const catalog = (typeof getAllGenresCatalog === 'function') ? getAllGenresCatalog() : BASE_GENRES_CATALOG;
    const found = catalog.find(g => 
        (g.name && g.name.toLowerCase() === lower) || 
        (g.code && g.code.toLowerCase() === lower)
    );
    if (found) {
        return {
            icon: found.icon || 'fa-music',
            color: found.color || 'chip-blue',
            code: found.code || genreName
        };
    }
    return {
        icon: 'fa-compact-disc',
        color: 'chip-indigo',
        code: genreName.replace(/[^a-zA-Z0-9]/g, '') || 'Genre'
    };
}

function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, m => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;'
    }[m]));
}

function highlightMatchHtml(text, query) {
    if (!query || !query.trim()) return escapeHtml(text);
    const escapedQuery = query.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(${escapedQuery})`, 'gi');
    const safeText = escapeHtml(text);
    return safeText.replace(regex, '<mark class="cool-autocomplete-match">$1</mark>');
}

function getMasterGenresItems() {
    const list = [];
    const seen = new Set();

    const datalist = document.getElementById('standardGenresList');
    if (datalist) {
        Array.from(datalist.querySelectorAll('option')).forEach(opt => {
            const v = (opt.value || opt.innerText || '').trim();
            if (v && !seen.has(v.toLowerCase())) {
                seen.add(v.toLowerCase());
                const meta = getGenreItemMeta(v);
                list.push({
                    value: v,
                    icon: meta.icon,
                    color: meta.color,
                    badge: meta.code
                });
            }
        });
    }

    const catalog = (typeof getAllGenresCatalog === 'function') ? getAllGenresCatalog() : BASE_GENRES_CATALOG;
    catalog.forEach(g => {
        const val = g.name || g.code;
        if (val && !seen.has(val.toLowerCase())) {
            seen.add(val.toLowerCase());
            list.push({
                value: val,
                icon: g.icon || 'fa-music',
                color: g.color || 'chip-blue',
                badge: g.code || val
            });
        }
    });

    return list;
}

function getStandardTagFieldsList() {
    const datalist = document.getElementById('standardTagFieldsList');
    if (datalist) {
        return Array.from(datalist.querySelectorAll('option')).map(o => (o.value || o.innerText || '').trim()).filter(Boolean);
    }
    return [
        "TITLE", "ARTIST", "ALBUM", "ALBUMARTIST", "TRACKNUMBER", "TRACKTOTAL", 
        "DISCNUMBER", "DISCTOTAL", "YEAR", "DATE", "GENRE", "COMMENT", 
        "COMPOSER", "COPYRIGHT", "PUBLISHER", "ORGANIZATION", "ISRC", "BPM", 
        "KEY", "INITIALKEY", "PRODUCER", "REMIXER", "MIXARTIST", "SUBTITLE", 
        "LYRICS", "UPC", "BARCODE", "CATALOGNUMBER", "ENCODER", "RATING", 
        "REPLAYGAIN_TRACK_GAIN", "REPLAYGAIN_TRACK_PEAK", "REPLAYGAIN_ALBUM_GAIN", 
        "REPLAYGAIN_ALBUM_PEAK", "SYNTHESIZER"
    ];
}

function attachCoolAutocomplete(inputEl, options = {}) {
    const {
        getItems = () => [],
        title = 'Suggestions',
        toggleBtn = null,
        onSelect = null
    } = options;

    let menuEl = null;
    let filteredItems = [];
    let activeIndex = -1;
    let isOpen = false;

    function positionMenu() {
        if (!menuEl || !inputEl) return;
        const rect = inputEl.getBoundingClientRect();
        const menuHeight = menuEl.offsetHeight || 220;
        const spaceBelow = window.innerHeight - rect.bottom;
        const spaceAbove = rect.top;

        menuEl.style.left = `${Math.max(10, rect.left)}px`;
        menuEl.style.width = `${Math.max(rect.width, 260)}px`;

        if (spaceBelow < menuHeight + 10 && spaceAbove > spaceBelow) {
            menuEl.style.top = 'auto';
            menuEl.style.bottom = `${window.innerHeight - rect.top + 4}px`;
            menuEl.style.transformOrigin = 'bottom center';
        } else {
            menuEl.style.top = `${rect.bottom + 4}px`;
            menuEl.style.bottom = 'auto';
            menuEl.style.transformOrigin = 'top center';
        }
    }

    function onScrollOrResize() {
        if (isOpen) positionMenu();
    }

    function renderList(query = '') {
        if (!menuEl) return;
        const listContainer = menuEl.querySelector('.cool-autocomplete-list');
        const countBadge = menuEl.querySelector('.cool-count-badge');
        if (!listContainer) return;

        listContainer.innerHTML = '';
        if (countBadge) countBadge.innerText = filteredItems.length;

        if (filteredItems.length === 0) {
            const emptyEl = document.createElement('div');
            emptyEl.className = 'cool-autocomplete-empty';
            emptyEl.innerHTML = `
                <i class="fa-solid fa-pen-nib text-cyan-400"></i>
                <div class="flex-1 truncate">
                    Custom: <strong class="text-white">${escapeHtml(query || 'value')}</strong>
                </div>
                <span class="text-[9.5px] font-mono text-slate-500">Press Enter</span>
            `;
            emptyEl.onclick = () => {
                close();
            };
            listContainer.appendChild(emptyEl);
            activeIndex = -1;
            return;
        }

        filteredItems.forEach((item, idx) => {
            const itemEl = document.createElement('div');
            itemEl.className = `cool-autocomplete-item ${idx === activeIndex ? 'active' : ''}`;
            itemEl.setAttribute('data-index', idx);
            
            const iconHtml = item.icon 
                ? `<div class="cool-autocomplete-icon ${item.color || 'chip-blue'}"><i class="fa-solid ${item.icon}"></i></div>`
                : `<div class="cool-autocomplete-icon chip-blue"><i class="fa-solid fa-music"></i></div>`;
            
            const badgeHtml = item.badge 
                ? `<span class="cool-autocomplete-badge">${escapeHtml(item.badge)}</span>`
                : '';

            itemEl.innerHTML = `
                <div class="flex items-center gap-2 min-w-0 flex-1">
                    ${iconHtml}
                    <span class="truncate font-medium text-slate-200">${highlightMatchHtml(item.value, query)}</span>
                </div>
                ${badgeHtml}
            `;

            itemEl.addEventListener('mouseenter', () => {
                activeIndex = idx;
                updateActiveVisual();
            });

            itemEl.addEventListener('pointerdown', (e) => {
                e.preventDefault();
                selectItem(item);
            });

            listContainer.appendChild(itemEl);
        });

        updateActiveVisual();
    }

    function updateActiveVisual() {
        if (!menuEl) return;
        const items = menuEl.querySelectorAll('.cool-autocomplete-item');
        items.forEach((el, i) => {
            if (i === activeIndex) {
                el.classList.add('active');
                el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
            } else {
                el.classList.remove('active');
            }
        });
    }

    function open(query = '') {
        closeAllAutocomplete();

        const allItems = getItems(query);
        const q = (query || '').trim().toLowerCase();

        if (!q) {
            filteredItems = allItems.slice(0, 50);
        } else {
            const startsWith = [];
            const contains = [];
            allItems.forEach(item => {
                const val = item.value.toLowerCase();
                const badge = (item.badge || '').toLowerCase();
                if (val.startsWith(q) || badge.startsWith(q)) {
                    startsWith.push(item);
                } else if (val.includes(q) || badge.includes(q)) {
                    contains.push(item);
                }
            });
            filteredItems = [...startsWith, ...contains].slice(0, 50);
        }

        activeIndex = filteredItems.length > 0 ? 0 : -1;

        if (!menuEl) {
            menuEl = document.createElement('div');
            menuEl.className = 'cool-autocomplete-menu';
            menuEl.innerHTML = `
                <div class="cool-autocomplete-header">
                    <span class="flex items-center gap-1.5">
                        <i class="fa-solid fa-sparkles text-cyan-400"></i> ${escapeHtml(title)}
                    </span>
                    <span class="cool-count-badge text-[9.5px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700/60">0</span>
                </div>
                <div class="cool-autocomplete-list"></div>
                <div class="cool-autocomplete-footer">
                    <span><kbd>↑↓</kbd> navigate</span>
                    <span><kbd>↵</kbd> select</span>
                    <span><kbd>esc</kbd> close</span>
                </div>
            `;
            document.body.appendChild(menuEl);
        }

        renderList(query);
        positionMenu();

        isOpen = true;
        activeCoolAutocomplete = {
            close,
            containsTarget: (target) => {
                return (menuEl && menuEl.contains(target)) || 
                       (inputEl && inputEl.contains(target)) || 
                       (toggleBtn && toggleBtn.contains(target));
            }
        };

        window.addEventListener('scroll', onScrollOrResize, true);
        window.addEventListener('resize', onScrollOrResize);
    }

    function close() {
        if (!isOpen) return;
        isOpen = false;
        if (menuEl && menuEl.parentNode) {
            menuEl.parentNode.removeChild(menuEl);
        }
        menuEl = null;
        window.removeEventListener('scroll', onScrollOrResize, true);
        window.removeEventListener('resize', onScrollOrResize);
        if (activeCoolAutocomplete && activeCoolAutocomplete.close === close) {
            activeCoolAutocomplete = null;
        }
    }

    function selectItem(item) {
        inputEl.value = item.value;
        close();
        if (typeof onSelect === 'function') {
            onSelect(item.value, item);
        }
        inputEl.dispatchEvent(new Event('input', { bubbles: true }));
        inputEl.dispatchEvent(new Event('change', { bubbles: true }));
        inputEl.focus();
    }

    inputEl.addEventListener('input', () => {
        open(inputEl.value);
    });

    inputEl.addEventListener('focus', () => {
        open(inputEl.value);
    });

    inputEl.addEventListener('click', () => {
        if (!isOpen) open(inputEl.value);
    });

    inputEl.addEventListener('keydown', (e) => {
        if (!isOpen) {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                open(inputEl.value);
            }
            return;
        }

        if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (filteredItems.length > 0) {
                activeIndex = (activeIndex + 1) % filteredItems.length;
                updateActiveVisual();
            }
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            if (filteredItems.length > 0) {
                activeIndex = (activeIndex - 1 + filteredItems.length) % filteredItems.length;
                updateActiveVisual();
            }
        } else if (e.key === 'Enter') {
            if (activeIndex >= 0 && filteredItems[activeIndex]) {
                e.preventDefault();
                selectItem(filteredItems[activeIndex]);
            } else {
                close();
            }
        } else if (e.key === 'Tab') {
            if (activeIndex >= 0 && filteredItems[activeIndex]) {
                selectItem(filteredItems[activeIndex]);
            } else {
                close();
            }
        } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            close();
        }
    });

    if (toggleBtn) {
        toggleBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (isOpen) {
                close();
            } else {
                inputEl.focus();
                open('');
            }
        });
    }

    return { open, close };
}

function attachCoolGenreAutocomplete(inputEl, toggleBtn = null) {
    return attachCoolAutocomplete(inputEl, {
        title: 'Standard Genres',
        toggleBtn,
        getItems: () => getMasterGenresItems(),
        onSelect: (selectedVal) => {
            syncGenreToComment(selectedVal);
            markPanelDirty('genre');
        }
    });
}

function attachCoolTagFieldAutocomplete(inputEl, toggleBtn = null) {
    return attachCoolAutocomplete(inputEl, {
        title: 'Tag Fields',
        toggleBtn,
        getItems: () => {
            return getStandardTagFieldsList().map(field => ({
                value: field,
                icon: 'fa-tag',
                color: 'chip-cyan',
                badge: 'TAG'
            }));
        }
    });
}

function addGenreLine(val = "") {
    const container = document.getElementById('genreInputsContainer');
    const row = document.createElement('div');
    row.className = 'flex gap-1 items-center relative w-full min-w-0';

    const inputWrapper = document.createElement('div');
    inputWrapper.className = 'relative flex-1 min-w-0 flex items-center';

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'input-m3 genre-input-field flex-1 min-w-0 w-full pr-7';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.placeholder = 'Select or type standard genre (autocomplete)...';
    input.value = val;
    input.addEventListener('input', () => {
        markPanelDirty('genre');
        syncGenreToComment(input.value);
    });
    input.addEventListener('change', () => {
        markPanelDirty('genre');
        syncGenreToComment(input.value);
    });

    const btnChevron = document.createElement('button');
    btnChevron.type = 'button';
    btnChevron.className = 'absolute right-1.5 text-slate-400 hover:text-cyan-400 p-1 flex items-center justify-center transition-colors rounded hover:bg-slate-800/60';
    btnChevron.innerHTML = '<i class="fa-solid fa-chevron-down text-[9.5px]"></i>';
    btnChevron.title = 'Browse standard genres';
    btnChevron.tabIndex = -1;

    inputWrapper.appendChild(input);
    inputWrapper.appendChild(btnChevron);

    const btnDel = document.createElement('button');
    btnDel.type = 'button';
    btnDel.tabIndex = -1;
    btnDel.className = 'btn btn-del';
    btnDel.innerHTML = '<i class="fa-solid fa-minus"></i>';
    btnDel.onclick = () => {
        markPanelDirty('genre');
        closeAllAutocomplete();
        if (container.children.length > 1) row.remove();
        else input.value = '';
    };

    input.addEventListener('keydown', (e) => {
        if (e.ctrlKey || e.metaKey) {
            if (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd') {
                e.preventDefault();
                const newRow = addGenreLine("");
                const nextInput = newRow ? newRow.querySelector('input') : null;
                if (nextInput) nextInput.focus();
            } else if (e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract') {
                e.preventDefault();
                closeAllAutocomplete();
                if (container.children.length > 1) {
                    const prevRow = row.previousElementSibling || row.nextElementSibling;
                    row.remove();
                    if (prevRow) {
                        const prevInput = prevRow.querySelector('input');
                        if (prevInput) prevInput.focus();
                    }
                } else {
                    input.value = '';
                }
            }
        }
    });

    row.appendChild(inputWrapper);
    row.appendChild(btnDel);
    container.appendChild(row);

    attachCoolGenreAutocomplete(input, btnChevron);
    return row;
}

function addAlbumArtistLine(val = "") {
    const container = document.getElementById('albumArtistInputsContainer');
    if (!container) return;
    const row = document.createElement('div');
    row.className = 'flex gap-1 items-center w-full min-w-0';

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'input-m3 album-artist-input-field flex-1 min-w-0';
    input.placeholder = 'Enter album artist name...';
    input.value = val;
    input.addEventListener('input', () => markPanelDirty('album_artist'));

    const btnDel = document.createElement('button');
    btnDel.type = 'button';
    btnDel.tabIndex = -1;
    btnDel.className = 'btn btn-del';
    btnDel.innerHTML = '<i class="fa-solid fa-minus"></i>';
    btnDel.onclick = () => {
        markPanelDirty('album_artist');
        if (container.children.length > 1) row.remove();
        else input.value = '';
    };

    input.addEventListener('keydown', (e) => {
        if (e.ctrlKey || e.metaKey) {
            if (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd') {
                e.preventDefault();
                const newRow = addAlbumArtistLine("");
                const nextInput = newRow ? newRow.querySelector('input') : null;
                if (nextInput) nextInput.focus();
            } else if (e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract') {
                e.preventDefault();
                if (container.children.length > 1) {
                    const prevRow = row.previousElementSibling || row.nextElementSibling;
                    row.remove();
                    if (prevRow) {
                        const prevInput = prevRow.querySelector('input');
                        if (prevInput) prevInput.focus();
                    }
                } else {
                    input.value = '';
                }
            }
        }
    });

    row.appendChild(input);
    row.appendChild(btnDel);
    container.appendChild(row);
    return row;
}

function getAlbumArtistValues() {
    return Array.from(document.querySelectorAll('.album-artist-input-field'))
        .map(i => i.value.trim()).filter(v => v.length > 0);
}

function setAlbumArtistValues(vals) {
    const container = document.getElementById('albumArtistInputsContainer');
    if (!container) return;
    container.innerHTML = '';
    if (!vals || vals.length === 0) addAlbumArtistLine("");
    else vals.forEach(v => addAlbumArtistLine(v));
}

function getArtistValues() {
    return Array.from(document.querySelectorAll('.artist-input-field'))
        .map(i => i.value.trim()).filter(v => v.length > 0);
}

function setArtistValues(vals) {
    const container = document.getElementById('artistInputsContainer');
    container.innerHTML = '';
    if (!vals || vals.length === 0) addArtistLine("");
    else vals.forEach(v => addArtistLine(v));
}

function getGenreValues() {
    return Array.from(document.querySelectorAll('.genre-input-field'))
        .map(i => i.value.trim()).filter(v => v.length > 0);
}

function setGenreValues(vals) {
    const container = document.getElementById('genreInputsContainer');
    container.innerHTML = '';
    if (!vals || vals.length === 0) addGenreLine("");
    else vals.forEach(v => addGenreLine(v));
}

// Track Loaders & Table Renderer (Auto-Clears table on drag & drop)
function requestLoadTracks(filePaths, clearBefore = false) {
    if (clearBefore) {
        loadedTracks = [];
        selectedTrackIndices = [];
    }

    fetch('/api/load_tracks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ file_paths: filePaths })
    })
    .then(r => r.json())
    .then(res => {
        addTracksToTable(res.tracks || []);
        if (loadedTracks.length > 0 && selectedTrackIndices.length === 0) {
            selectedTrackIndices = [0];
            renderTable();
            populateTagPanel(loadedTracks[0]);
        }
    })
    .catch(err => console.error('Error loading tracks:', err));
}

function addTracksToTable(newTracks) {
    newTracks.forEach(t => {
        const exists = loadedTracks.some(existing => existing.filepath === t.filepath);
        if (!exists) loadedTracks.push(t);
    });
    renderTable();
    updateStatus(`Loaded ${loadedTracks.length} track(s) into table`);
}

function renderTable() {
    const table = document.getElementById('trackTable');
    const tbody = document.getElementById('trackTableBody');
    if (!tbody) return;
    tbody.innerHTML = '';

    const visibleCols = tableColumns.filter(c => c.visible);

    if (loadedTracks.length === 0) {
        if (table) table.classList.add('is-empty');
        tbody.innerHTML = `
            <tr class="empty-row">
                <td colspan="${visibleCols.length || 10}" class="text-center text-slate-400 py-16">
                    <svg class="w-12 h-12 text-slate-600 mx-auto mb-2" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12"></path></svg>
                    No tracks loaded. Drop audio files/folders or click 📂 Add Files.
                </td>
            </tr>`;
        return;
    }

    if (table) table.classList.remove('is-empty');

    loadedTracks.forEach((track, index) => {
        const tr = document.createElement('tr');
        tr.draggable = true;

        if (selectedTrackIndices.includes(index)) {
            tr.classList.add('selected');
        }

        // Check if track has paired companion (MP3 + FLAC/WAV with same name stem)
        const pairs = getPairedTrackIndices(index);
        const isLinked = pairs.length > 0;
        if (isLinked) {
            tr.classList.add('paired-link-row');
        }

        visibleCols.forEach(col => {
            const td = document.createElement('td');
            td.style.width = `${col.width}px`;
            td.style.minWidth = `${col.minWidth}px`;
            td.className = `py-2 px-3 truncate ${col.align === 'center' ? 'text-center' : col.align === 'right' ? 'text-right' : 'text-left'}`;

            if (col.id === 'cover') {
                td.className += ' text-center';
                if (track.cover_b64) {
                    td.innerHTML = `<img src="${track.cover_b64}" width="32" height="32" class="table-thumb mx-auto aspect-square object-cover" alt="cover">`;
                } else {
                    td.innerHTML = `<i class="fa-solid fa-music text-slate-400 text-base"></i>`;
                }
            } else if (col.id === 'filename') {
                if (isLinked) {
                    const pairedFormats = pairs.map(p => loadedTracks[p]?.format).filter(Boolean).join('+');
                    td.innerHTML = `<div class="flex items-center gap-1.5 truncate">
                        <span class="link-badge" title="Auto-Linked with ${pairedFormats}"><i class="fa-solid fa-link"></i> Linked</span>
                        <span class="truncate">${track.filename}</span>
                    </div>`;
                } else {
                    td.innerText = track.filename;
                }
                td.classList.add('cell-editable');
                td.title = 'Click once to select, pause and click again to rename (or press F2)';
                td.onclick = (e) => handleEditableCellClick(td, index, col, e);
            } else if (col.id === 'format') {
                const formatPillClass = `pill pill-${(track.format || 'mp3').toLowerCase()}`;
                td.innerHTML = `<span class="${formatPillClass}">${track.format}</span>`;
            } else if (col.id === 'bitrate') {
                td.className += ' font-mono text-[11px] text-slate-300';
                td.innerText = track.bitrate || '-';
            } else if (col.id === 'duration') {
                td.className += ' font-mono text-[11px] text-slate-300';
                td.innerText = track.duration || '-';
            } else if (col.id === 'filepath') {
                td.className += ' font-mono text-[10px] text-slate-400';
                td.innerText = track.filepath || '-';
            } else {
                // Editable text columns (title, artist, album_artist, album, genre, comment, track, year)
                let displayVal = '-';
                if (col.id === 'title') displayVal = track.title || '-';
                else if (col.id === 'artist') displayVal = track.artist_disp || (Array.isArray(track.artist) ? track.artist.join(', ') : track.artist) || '-';
                else if (col.id === 'album_artist') displayVal = track.album_artist_disp || (Array.isArray(track.album_artist) ? track.album_artist.join(', ') : track.album_artist) || '-';
                else if (col.id === 'album') displayVal = track.album || '-';
                else if (col.id === 'genre') displayVal = track.genre_disp || (Array.isArray(track.genre) ? track.genre.join(', ') : track.genre) || '-';
                else if (col.id === 'comment') displayVal = track.comment || '-';
                else if (col.id === 'track') {
                    displayVal = track.track || '-';
                    td.className += ' font-mono font-semibold';
                } else if (col.id === 'year') {
                    displayVal = track.year || '-';
                    td.className += ' font-mono';
                }

                td.innerText = displayVal;

                if (col.editable) {
                    td.classList.add('cell-editable');
                    td.title = `Click once to select, pause and click again to edit ${col.label}`;
                    td.onclick = (e) => handleEditableCellClick(td, index, col, e);
                }
            }

            tr.appendChild(td);
        });

        // Dragging rows from table to Auto-Tagger zones
        tr.ondragstart = (e) => {
            const tracksToDrag = selectedTrackIndices.includes(index)
                ? selectedTrackIndices.map(i => loadedTracks[i])
                : [track];
            draggedTableTracks = tracksToDrag;
            e.dataTransfer.setData('text/plain', JSON.stringify({ type: 'table-tracks', count: tracksToDrag.length }));
            e.dataTransfer.effectAllowed = 'copyMove';
        };

        tr.ondragend = () => {
            draggedTableTracks = [];
        };

        // Linked companion highlight on hover
        tr.onmouseenter = () => {
            if (isLinked) {
                pairs.forEach(pIdx => {
                    const rows = tbody.querySelectorAll('tr:not(.empty-row)');
                    if (rows[pIdx]) rows[pIdx].classList.add('paired-highlight');
                });
            }
        };

        tr.onmouseleave = () => {
            if (isLinked) {
                pairs.forEach(pIdx => {
                    const rows = tbody.querySelectorAll('tr:not(.empty-row)');
                    if (rows[pIdx]) rows[pIdx].classList.remove('paired-highlight');
                });
            }
        };

        tr.onclick = (e) => onRowClick(index, e);
        tr.ondblclick = (e) => {
            if (inlineEditTimer) {
                clearTimeout(inlineEditTimer);
                inlineEditTimer = null;
            }
            playTrack(track);
        };
        tr.oncontextmenu = (e) => onRowContextMenu(index, e);

        tbody.appendChild(tr);
    });
}

function handleEditableCellClick(td, index, col, e) {
    if (td.querySelector('.table-inline-input')) return;

    const isAlreadySelected = selectedTrackIndices.length === 1 && selectedTrackIndices[0] === index;
    const now = Date.now();
    const timeSinceLast = now - lastCellClick.time;

    // Mp3tag / Explorer behavior: Click once, wait a moment, then 2nd click on already selected cell
    if (isAlreadySelected && lastCellClick.trackIndex === index && lastCellClick.colId === col.id && timeSinceLast >= 350) {
        if (inlineEditTimer) clearTimeout(inlineEditTimer);
        // Short debounce (280ms): if user double-clicks rapidly to play audio, dblclick cancels this timer and plays preview!
        inlineEditTimer = setTimeout(() => {
            inlineEditTimer = null;
            startInlineCellEdit(td, index, col);
        }, 280);
        lastCellClick = { trackIndex: index, colId: col.id, time: now };
        return;
    }

    // 1st click:
    if (inlineEditTimer) {
        clearTimeout(inlineEditTimer);
        inlineEditTimer = null;
    }
    lastCellClick = { trackIndex: index, colId: col.id, time: now };
}

function startEditingSelectedTrack(trackIndex, colId = 'filename') {
    if (trackIndex < 0 || trackIndex >= loadedTracks.length) return;
    const rows = document.querySelectorAll('#trackTableBody tr:not(.empty-row)');
    if (rows[trackIndex]) {
        const visibleCols = tableColumns.filter(c => c.visible);
        const colIdx = visibleCols.findIndex(c => c.id === colId);
        if (colIdx !== -1 && rows[trackIndex].children[colIdx]) {
            const td = rows[trackIndex].children[colIdx];
            const col = visibleCols[colIdx];
            startInlineCellEdit(td, trackIndex, col);
        }
    }
}

function flashEditedCell(trackIndex, colId) {
    setTimeout(() => {
        const rows = document.querySelectorAll('#trackTableBody tr:not(.empty-row)');
        if (rows[trackIndex]) {
            const visibleCols = tableColumns.filter(c => c.visible);
            const colIdx = visibleCols.findIndex(c => c.id === colId);
            if (colIdx !== -1 && rows[trackIndex].children[colIdx]) {
                const targetCell = rows[trackIndex].children[colIdx];
                targetCell.classList.add('cell-just-edited');
                setTimeout(() => targetCell.classList.remove('cell-just-edited'), 1200);
            }
        }
    }, 50);
}

async function handleDirectRename(trackIndex, newFilename) {
    const track = loadedTracks[trackIndex];
    if (!track) return;

    const autoLinkEnabled = document.getElementById('chkAutoLink')?.checked;
    const pairs = autoLinkEnabled ? getPairedTrackIndices(trackIndex) : [];
    const affectedIndices = [trackIndex, ...pairs];
    const beforeSnapshot = createTracksSnapshot(affectedIndices);

    try {
        updateStatus(`⏳ Renaming file to "${newFilename}"...`);
        const resp = await fetch('/api/rename_file_direct', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ filepath: track.filepath, new_filename: newFilename })
        });
        const res = await resp.json();

        if (res.error) {
            alert(`Could not rename file: ${res.error}`);
            updateStatus(`⚠️ Rename error: ${res.error}`);
            renderTable();
            return;
        }

        // Update main track in memory
        if (res.track) {
            loadedTracks[trackIndex] = res.track;
        } else {
            track.filepath = res.new_filepath;
            track.filename = res.new_filename;
        }

        // If paired companion files exist and auto-link is enabled, rename them too
        if (pairs.length > 0) {
            const newStem = getFilenameStem(res.new_filename);
            for (const pIdx of pairs) {
                const pairTrack = loadedTracks[pIdx];
                if (pairTrack) {
                    const pairExt = pairTrack.filename.includes('.') ? pairTrack.filename.substring(pairTrack.filename.lastIndexOf('.')) : '';
                    const pairNewName = `${newStem}${pairExt}`;
                    try {
                        const pairResp = await fetch('/api/rename_file_direct', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ filepath: pairTrack.filepath, new_filename: pairNewName })
                        });
                        const pairRes = await pairResp.json();
                        if (pairRes.track) loadedTracks[pIdx] = pairRes.track;
                    } catch (e) {
                        console.error('Error renaming paired track:', e);
                    }
                }
            }
        }

        const afterSnapshot = createTracksSnapshot(affectedIndices);
        pushUndoAction(`Rename to "${res.new_filename}"`, beforeSnapshot, afterSnapshot);

        if (selectedTrackIndices.includes(trackIndex)) {
            populateTagPanel(loadedTracks[trackIndex], selectedTrackIndices);
        }

        renderTable();
        flashEditedCell(trackIndex, 'filename');
        updateStatus(`✅ Renamed to "${res.new_filename}"`);

    } catch (err) {
        console.error('Error renaming track:', err);
        updateStatus(`⚠️ Rename failed: ${err.message}`);
        renderTable();
    }
}

function startInlineCellEdit(td, trackIndex, col) {
    if (td.querySelector('.table-inline-input')) return;
    const track = loadedTracks[trackIndex];
    if (!track) return;

    let currentVal = '';
    if (col.id === 'filename') currentVal = track.filename || '';
    else if (col.id === 'title') currentVal = track.title !== '-' ? (track.title || '') : '';
    else if (col.id === 'artist') currentVal = track.artist_disp !== '-' ? (track.artist_disp || '') : (Array.isArray(track.artist) ? track.artist.join(', ') : (track.artist || ''));
    else if (col.id === 'album_artist') currentVal = track.album_artist_disp !== '-' ? (track.album_artist_disp || '') : (Array.isArray(track.album_artist) ? track.album_artist.join(', ') : (track.album_artist || ''));
    else if (col.id === 'album') currentVal = track.album !== '-' ? (track.album || '') : '';
    else if (col.id === 'genre') currentVal = track.genre_disp !== '-' ? (track.genre_disp || '') : (Array.isArray(track.genre) ? track.genre.join(', ') : (track.genre || ''));
    else if (col.id === 'comment') currentVal = track.comment !== '-' ? (track.comment || '') : '';
    else if (col.id === 'track') currentVal = track.track !== '-' ? (track.track || '') : '';
    else if (col.id === 'year') currentVal = track.year !== '-' ? (track.year || '') : '';

    const origHtml = td.innerHTML;
    td.innerHTML = '';

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'table-inline-input';
    input.value = currentVal;
    input.spellcheck = false;

    // Prevent row clicks / drag when interacting inside input
    input.onclick = (e) => e.stopPropagation();
    input.ondblclick = (e) => e.stopPropagation();
    input.onmousedown = (e) => e.stopPropagation();

    let committed = false;

    const commitChange = async () => {
        if (committed) return;
        committed = true;
        const newVal = input.value.trim();

        if (col.id === 'filename') {
            if (!newVal || newVal === track.filename) {
                renderTable();
                return;
            }
            await handleDirectRename(trackIndex, newVal);
            return;
        }

        // Auto-link synchronization
        const autoLinkEnabled = document.getElementById('chkAutoLink')?.checked;
        const affectedIndices = [trackIndex];
        if (autoLinkEnabled) {
            const pairs = getPairedTrackIndices(trackIndex);
            pairs.forEach(pIdx => {
                if (loadedTracks[pIdx]) {
                    if (!affectedIndices.includes(pIdx)) affectedIndices.push(pIdx);
                }
            });
        }

        const beforeSnapshot = createTracksSnapshot(affectedIndices);

        // Apply metadata tag changes
        affectedIndices.forEach(idx => {
            if (loadedTracks[idx]) applyColumnEditToTrack(loadedTracks[idx], col.id, newVal);
        });

        // If edited track is selected, update tag panel
        if (selectedTrackIndices.includes(trackIndex)) {
            populateTagPanel(track, selectedTrackIndices);
        }

        // Auto-save changes to backend for all affected files
        saveEditedTagsToBackend(affectedIndices, col.label);

        const afterSnapshot = createTracksSnapshot(affectedIndices);
        pushUndoAction(`Edit ${col.label}`, beforeSnapshot, afterSnapshot);

        renderTable();
        flashEditedCell(trackIndex, col.id);
    };

    const cancelChange = () => {
        if (committed) return;
        committed = true;
        td.innerHTML = origHtml;
    };

    input.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
            e.preventDefault();
            commitChange();
        } else if (e.key === 'Escape') {
            e.preventDefault();
            cancelChange();
        }
    });

    input.addEventListener('blur', () => {
        commitChange();
    });

    td.appendChild(input);
    input.focus();

    if (col.id === 'filename') {
        const dotIdx = currentVal.lastIndexOf('.');
        if (dotIdx > 0) {
            input.setSelectionRange(0, dotIdx);
        } else {
            input.select();
        }
    } else {
        input.select();
    }
}

function applyColumnEditToTrack(track, colId, newVal) {
    if (colId === 'title') {
        track.title = newVal || '-';
    } else if (colId === 'artist') {
        const parts = newVal ? newVal.split(/[,/;&]\s*|\s+feat\.\s+|\s+ft\.\s+/i).map(s => s.trim()).filter(Boolean) : [];
        track.artist = parts.length > 0 ? parts : (newVal ? [newVal] : []);
        track.artist_disp = newVal || '-';
    } else if (colId === 'album_artist') {
        const parts = newVal ? newVal.split(/[,/;&]\s*|\s+feat\.\s+|\s+ft\.\s+/i).map(s => s.trim()).filter(Boolean) : [];
        track.album_artist = parts.length > 0 ? parts : (newVal ? [newVal] : []);
        track.album_artist_disp = newVal || '-';
    } else if (colId === 'album') {
        track.album = newVal || '-';
    } else if (colId === 'genre') {
        const parts = newVal ? newVal.split(/[,/;&]\s*/).map(s => s.trim()).filter(Boolean) : [];
        track.genre = parts.length > 0 ? parts : (newVal ? [newVal] : []);
        track.genre_disp = newVal || '-';
    } else if (colId === 'comment') {
        track.comment = newVal || '-';
    } else if (colId === 'track') {
        track.track = newVal || '-';
    } else if (colId === 'year') {
        track.year = newVal || '-';
    }
}

function saveEditedTagsToBackend(indices, fieldLabel = 'tag') {
    indices.forEach(idx => {
        const t = loadedTracks[idx];
        if (!t) return;

        const tagsDict = {
            title: [t.title !== '-' ? t.title : ''],
            artist: Array.isArray(t.artist) ? t.artist : (t.artist_disp !== '-' ? [t.artist_disp] : []),
            album_artist: Array.isArray(t.album_artist) ? t.album_artist : (t.album_artist_disp !== '-' ? [t.album_artist_disp] : []),
            album: [t.album !== '-' ? t.album : ''],
            year: [t.year !== '-' ? t.year : ''],
            track: [t.track !== '-' ? t.track : ''],
            genre: Array.isArray(t.genre) ? t.genre : (t.genre_disp !== '-' ? [t.genre_disp] : []),
            comment: t.comment !== '-' ? t.comment : ''
        };

        fetch('/api/save_tags', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ filepath: t.filepath, tags: tagsDict, cover_b64: t.cover_b64 })
        })
        .then(r => r.json())
        .then(res => {
            if (res.track) {
                loadedTracks[idx] = res.track;
            }
        })
        .catch(err => console.error('Error saving inline tag edit:', err));
    });

    updateStatus(`💾 Updated "${fieldLabel}" tag in ${indices.length} file(s)`);
}

function createTd(text, extraClass = '') {
    const td = document.createElement('td');
    td.className = `py-2 px-3 truncate ${extraClass}`;
    td.innerText = text || '-';
    return td;
}

function onRowClick(index, e) {
    if (e.shiftKey && lastSelectedAnchorIndex >= 0 && lastSelectedAnchorIndex < loadedTracks.length) {
        const start = Math.min(lastSelectedAnchorIndex, index);
        const end = Math.max(lastSelectedAnchorIndex, index);
        const range = [];
        for (let i = start; i <= end; i++) {
            range.push(i);
        }

        if (e.ctrlKey || e.metaKey) {
            const set = new Set(selectedTrackIndices);
            range.forEach(idx => set.add(idx));
            selectedTrackIndices = Array.from(set).sort((a, b) => a - b);
        } else {
            selectedTrackIndices = range;
        }
        renderTable();
    } else if (e.ctrlKey || e.metaKey) {
        if (selectedTrackIndices.includes(index)) {
            selectedTrackIndices = selectedTrackIndices.filter(i => i !== index);
        } else {
            selectedTrackIndices.push(index);
            selectedTrackIndices.sort((a, b) => a - b);
        }
        lastSelectedAnchorIndex = index;
        renderTable();
    } else {
        const wasAlreadySingleSelected = selectedTrackIndices.length === 1 && selectedTrackIndices[0] === index;
        if (!wasAlreadySingleSelected) {
            selectedTrackIndices = [index];
            renderTable();
        }
        lastSelectedAnchorIndex = index;
    }

    if (selectedTrackIndices.length > 0) {
        const track = loadedTracks[selectedTrackIndices[0]];
        populateTagPanel(track, selectedTrackIndices);
    }
}

function populateTagPanel(track, indices = selectedTrackIndices) {
    if (!track) return;
    panelDirtyFields.clear();
    currentCoverB64 = null;
    updateSaveButtonUI();
    const isMulti = Array.isArray(indices) && indices.length > 1;

    const titleInput = document.getElementById('tagTitle');
    const albumInput = document.getElementById('tagAlbum');
    const yearInput = document.getElementById('tagYear');
    const trackInput = document.getElementById('tagTrack');
    const commentInput = document.getElementById('tagComment');

    if (!isMulti) {
        titleInput.placeholder = 'Enter Title...';
        titleInput.value = track.title !== '-' ? track.title : '';

        setArtistValues(track.artist);
        setAlbumArtistValues(track.album_artist || []);

        albumInput.placeholder = 'Enter Album...';
        albumInput.value = track.album !== '-' ? track.album : '';

        yearInput.placeholder = 'Year...';
        yearInput.value = track.year !== '-' ? track.year : '';

        trackInput.placeholder = 'Track...';
        trackInput.value = track.track !== '-' ? track.track : '';

        setGenreValues(track.genre);

        // Comment & Library Genre
        let commentVal = track.comment !== '-' ? track.comment : '';
        const btnToggleExt = document.getElementById('btnToggleExtendedComment');
        const isExt = isExtendedTrack(track);
        if (isExt && appConfig.auto_extended_comment !== false) {
            btnToggleExt.classList.add('btn-extended-active');
            btnToggleExt.innerText = '✓ Extended';
            if (commentVal && !/\bExtended\b/i.test(commentVal)) {
                commentVal = `${commentVal} Extended`;
            } else if (!commentVal) {
                commentVal = 'Extended';
            }
        } else if (/\bExtended\b/i.test(commentVal)) {
            btnToggleExt.classList.add('btn-extended-active');
            btnToggleExt.innerText = '✓ Extended';
        } else {
            btnToggleExt.classList.remove('btn-extended-active');
            btnToggleExt.innerText = '+ Extended';
        }

        commentInput.placeholder = 'Comment...';
        commentInput.value = commentVal;
        updateCommentUIState();

        if (track.cover_b64) {
            displayCoverArtInPanel(track.cover_b64, track.cover_width, track.cover_height, track.cover_size_kb);
        } else {
            setCoverPlaceholder();
        }
        currentCoverB64 = null;
        return;
    }

    // MULTI-SELECTION HANDLING (Mp3tag-style keep non-uniform fields)
    const selectedTracks = indices.map(i => loadedTracks[i]).filter(Boolean);

    // Title: Check if all identical
    const allTitles = selectedTracks.map(t => t.title !== '-' ? t.title : '');
    const firstTitle = allTitles[0];
    const sameTitle = allTitles.every(t => t === firstTitle);
    if (sameTitle && firstTitle) {
        titleInput.value = firstTitle;
        titleInput.placeholder = 'Enter Title...';
    } else {
        titleInput.value = '';
        titleInput.placeholder = '< keep original titles >';
    }

    // Album: Check if all identical
    const allAlbums = selectedTracks.map(t => t.album !== '-' ? t.album : '');
    const firstAlbum = allAlbums[0];
    const sameAlbum = allAlbums.every(a => a === firstAlbum);
    if (sameAlbum && firstAlbum) {
        albumInput.value = firstAlbum;
        albumInput.placeholder = 'Enter Album...';
    } else {
        albumInput.value = '';
        albumInput.placeholder = '< keep >';
    }

    // Year: Check if all identical
    const allYears = selectedTracks.map(t => t.year !== '-' ? t.year : '');
    const firstYear = allYears[0];
    const sameYear = allYears.every(y => y === firstYear);
    if (sameYear && firstYear) {
        yearInput.value = firstYear;
        yearInput.placeholder = 'Year...';
    } else {
        yearInput.value = '';
        yearInput.placeholder = '< keep >';
    }

    // Track #: Check if all identical
    const allTrackNums = selectedTracks.map(t => t.track !== '-' ? t.track : '');
    const firstTrackNum = allTrackNums[0];
    const sameTrackNum = allTrackNums.every(tr => tr === firstTrackNum);
    if (sameTrackNum && firstTrackNum) {
        trackInput.value = firstTrackNum;
        trackInput.placeholder = 'Track...';
    } else {
        trackInput.value = '';
        trackInput.placeholder = '< keep >';
    }

    // Comment: Check if all identical
    const allComments = selectedTracks.map(t => t.comment !== '-' ? t.comment : '');
    const firstComment = allComments[0];
    const sameComment = allComments.every(c => c === firstComment);
    if (sameComment && firstComment) {
        commentInput.value = firstComment;
        commentInput.placeholder = 'Comment...';
    } else {
        commentInput.value = '';
        commentInput.placeholder = '< keep >';
    }
    updateCommentUIState();

    // Artists: Check if all identical
    const allArtistsJson = selectedTracks.map(t => JSON.stringify(t.artist || []));
    if (allArtistsJson.every(a => a === allArtistsJson[0]) && selectedTracks[0].artist?.length > 0) {
        setArtistValues(selectedTracks[0].artist);
    } else {
        setArtistValues([]);
        const firstArtistInp = document.querySelector('.artist-input-field');
        if (firstArtistInp) firstArtistInp.placeholder = '< keep original artists >';
    }

    // Album Artists: Check if all identical
    const allAlbArtistsJson = selectedTracks.map(t => JSON.stringify(t.album_artist || []));
    if (allAlbArtistsJson.every(a => a === allAlbArtistsJson[0]) && selectedTracks[0].album_artist?.length > 0) {
        setAlbumArtistValues(selectedTracks[0].album_artist);
    } else {
        setAlbumArtistValues([]);
        const firstAlbArtistInp = document.querySelector('.album-artist-input-field');
        if (firstAlbArtistInp) firstAlbArtistInp.placeholder = '< keep >';
    }

    // Genres: Check if all identical
    const allGenresJson = selectedTracks.map(t => JSON.stringify(t.genre || []));
    if (allGenresJson.every(g => g === allGenresJson[0]) && selectedTracks[0].genre?.length > 0) {
        setGenreValues(selectedTracks[0].genre);
    } else {
        setGenreValues([]);
        const firstGenreInp = document.querySelector('.genre-input-field');
        if (firstGenreInp) firstGenreInp.placeholder = '< keep >';
    }

    // Cover art: Check if all have identical cover
    const allCovers = selectedTracks.map(t => t.cover_b64 || '');
    if (allCovers.every(c => c === allCovers[0]) && allCovers[0]) {
        displayCoverArtInPanel(allCovers[0], selectedTracks[0]?.cover_width, selectedTracks[0]?.cover_height, selectedTracks[0]?.cover_size_kb);
    } else {
        setCoverPlaceholder();
    }
    currentCoverB64 = null;
    updateSaveButtonUI();
}

// Helper: Find paired track indices (e.g. MP3 <-> FLAC with same base filename)
function getPairedTrackIndices(trackIdx) {
    if (trackIdx < 0 || trackIdx >= loadedTracks.length) return [];
    const sourceTrack = loadedTracks[trackIdx];
    if (!sourceTrack || !sourceTrack.filename) return [];
    const srcBase = getFilenameStem(sourceTrack.filename).trim().toLowerCase();
    if (!srcBase) return [];
    const srcDir = getFileDir(sourceTrack.filepath).toLowerCase();
    const srcFmt = (sourceTrack.format || '').toLowerCase();

    const pairs = [];
    loadedTracks.forEach((t, idx) => {
        if (idx !== trackIdx && t && t.filename) {
            const tBase = getFilenameStem(t.filename).trim().toLowerCase();
            const tDir = getFileDir(t.filepath).toLowerCase();
            const tFmt = (t.format || '').toLowerCase();
            if (tBase === srcBase && tDir === srcDir && tFmt !== srcFmt) {
                pairs.push(idx);
            }
        }
    });
    return pairs;
}

function getFilenameStem(fname) {
    const lastDot = fname.lastIndexOf('.');
    return lastDot !== -1 ? fname.substring(0, lastDot) : fname;
}

function getFileDir(fpath) {
    const lastSep = Math.max(fpath.lastIndexOf('/'), fpath.lastIndexOf('\\'));
    return lastSep !== -1 ? fpath.substring(0, lastSep) : '';
}

// Saving Tags with Auto-Link Support & Non-Destructive Multi-Select Guard
function saveManualTags() {
    if (selectedTrackIndices.length === 0) {
        updateStatus("⚠️ Please select a track from the table first.");
        return;
    }

    const autoLinkEnabled = document.getElementById('chkAutoLink')?.checked;

    let allTargetIndices = [...selectedTrackIndices];
    if (autoLinkEnabled) {
        selectedTrackIndices.forEach(idx => {
            const pairs = getPairedTrackIndices(idx);
            pairs.forEach(pIdx => {
                if (!allTargetIndices.includes(pIdx)) {
                    allTargetIndices.push(pIdx);
                }
            });
        });
    }

    const isMulti = allTargetIndices.length > 1;

    const rawTitle = document.getElementById('tagTitle').value.trim();
    const rawAlbum = document.getElementById('tagAlbum').value.trim();
    const rawYear = document.getElementById('tagYear').value.trim();
    const rawTrack = document.getElementById('tagTrack').value.trim();
    const rawComment = document.getElementById('tagComment').value.trim();
    const rawArtists = getArtistValues();
    const rawAlbumArtists = getAlbumArtistValues();
    const rawGenres = getGenreValues();

    // Check if all selected/target tracks are linked pairs of the same song (e.g. MP3 + WAV/FLAC)
    const distinctSongStems = new Set(
        allTargetIndices.map(idx => {
            const t = loadedTracks[idx];
            return t ? getFilenameStem(t.filename).trim().toLowerCase() : '';
        }).filter(Boolean)
    );
    const isPairedGroup = distinctSongStems.size <= 1 && allTargetIndices.every(idx =>
        idx === allTargetIndices[0] || getPairedTrackIndices(allTargetIndices[0]).includes(idx)
    );

    // Safety guard against destructive retitling across multiple tracks
    // (Bypass warning when saving paired formats of the same song like MP3+WAV or MP3+FLAC)
    if (isMulti && !isPairedGroup && rawTitle && panelDirtyFields.has('title')) {
        const hasDifferingTitles = allTargetIndices.some(idx => {
            const t = loadedTracks[idx];
            return t && t.title !== rawTitle;
        });
        if (hasDifferingTitles) {
            const proceed = confirm(`⚠️ Warning: You entered the title "${rawTitle}" with ${allTargetIndices.length} tracks selected.\n\nThis will set ALL selected tracks to the EXACT SAME title. Are you sure you want to do this?`);
            if (!proceed) {
                return;
            }
        }
    }

    // Capture state before save for Undo
    const beforeSnapshot = createTracksSnapshot(allTargetIndices);

    updateStatus(`⏳ Saving tags to ${allTargetIndices.length} track(s)...`);

    const isMultiDistinct = isMulti && !isPairedGroup;

    let promises = allTargetIndices.map(idx => {
        const track = loadedTracks[idx];
        if (!track) return Promise.resolve();

        // Determine tags for this individual track:
        // When multiple distinct songs are selected, ONLY overwrite fields the user explicitly edited in the panel!
        const trackTitle = (isMultiDistinct && (!panelDirtyFields.has('title') || !rawTitle))
            ? (track.title !== '-' ? track.title : '')
            : rawTitle;

        const trackAlbum = (isMultiDistinct && !panelDirtyFields.has('album'))
            ? (track.album !== '-' ? track.album : '')
            : rawAlbum;

        const trackYear = (isMultiDistinct && !panelDirtyFields.has('year'))
            ? (track.year !== '-' ? track.year : '')
            : rawYear;

        const trackTrack = (isMultiDistinct && !panelDirtyFields.has('track'))
            ? (track.track !== '-' ? track.track : '')
            : rawTrack;

        const trackComment = (isMultiDistinct && !panelDirtyFields.has('comment'))
            ? (track.comment !== '-' ? track.comment : '')
            : rawComment;

        const trackArtists = (isMultiDistinct && (!panelDirtyFields.has('artist') || rawArtists.length === 0))
            ? (Array.isArray(track.artist) ? track.artist : (track.artist_disp && track.artist_disp !== '-' ? [track.artist_disp] : []))
            : rawArtists;

        const trackAlbumArtists = (isMultiDistinct && (!panelDirtyFields.has('album_artist') || rawAlbumArtists.length === 0))
            ? (Array.isArray(track.album_artist) ? track.album_artist : (track.album_artist_disp && track.album_artist_disp !== '-' ? [track.album_artist_disp] : []))
            : rawAlbumArtists;

        const trackGenres = (isMultiDistinct && (!panelDirtyFields.has('genre') || rawGenres.length === 0))
            ? (Array.isArray(track.genre) ? track.genre : (track.genre_disp && track.genre_disp !== '-' ? [track.genre_disp] : []))
            : rawGenres;

        // Artwork: only replace if user explicitly selected/dropped a new cover
        const coverToSend = currentCoverB64 !== null ? currentCoverB64 : track.cover_b64;

        const tagsDict = {
            title: [trackTitle],
            artist: trackArtists,
            album_artist: trackAlbumArtists,
            album: [trackAlbum],
            year: [trackYear],
            track: [trackTrack],
            genre: trackGenres,
            comment: trackComment
        };

        return fetch('/api/save_tags', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ filepath: track.filepath, tags: tagsDict, cover_b64: coverToSend })
        })
        .then(r => r.json())
        .then(res => {
            if (res.track) {
                loadedTracks[idx] = res.track;
            } else if (res.error) {
                console.error(`Save error for ${track.filename}:`, res.error);
            }
        })
        .catch(err => {
            console.error(`Error saving track ${track.filename}:`, err);
        });
    });

    Promise.all(promises).then(() => {
        panelDirtyFields.clear();
        currentCoverB64 = null;
        updateSaveButtonUI();

        // Record undo action
        const afterSnapshot = createTracksSnapshot(allTargetIndices);
        pushUndoAction(`Save tags (${allTargetIndices.length} tracks)`, beforeSnapshot, afterSnapshot);

        renderTable();
        const linkMsg = autoLinkEnabled && allTargetIndices.length > selectedTrackIndices.length
            ? ` (Auto-linked to ${allTargetIndices.length} files)`
            : '';
        updateStatus(`💾 Saved tags & artwork to ${allTargetIndices.length} track(s)${linkMsg}!`);

        if (selectedTrackIndices.length > 0) {
            populateTagPanel(loadedTracks[selectedTrackIndices[0]], selectedTrackIndices);
        }
    });
}

function fillTagsFromFilename() {
    if (selectedTrackIndices.length === 0) {
        updateStatus("⚠️ Please select a track from the table first.");
        return;
    }

    const autoLinkEnabled = document.getElementById('chkAutoLink') ? document.getElementById('chkAutoLink').checked : false;
    let targetIndices = [...selectedTrackIndices];
    if (autoLinkEnabled) {
        selectedTrackIndices.forEach(idx => {
            const pairs = getPairedTrackIndices(idx);
            pairs.forEach(pIdx => {
                if (!targetIndices.includes(pIdx)) {
                    targetIndices.push(pIdx);
                }
            });
        });
    }

    const filepaths = targetIndices.map(i => loadedTracks[i]?.filepath).filter(Boolean);
    if (filepaths.length === 0) return;

    const beforeSnapshot = createTracksSnapshot(targetIndices);
    updateStatus(`🪄 Parsing tags from filename for ${filepaths.length} track(s)...`, true);

    fetch('/api/filename_tags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filepaths, save: true })
    })
    .then(r => r.json())
    .then(res => {
        if (res.tracks && res.tracks.length > 0) {
            res.tracks.forEach(updatedTrack => {
                const normUpd = normFilepath(updatedTrack.filepath);
                const idx = loadedTracks.findIndex(t => normFilepath(t.filepath) === normUpd);
                if (idx !== -1) {
                    loadedTracks[idx] = updatedTrack;
                }
            });

            renderTable();

            if (selectedTrackIndices.length > 0) {
                const activeTrack = loadedTracks[selectedTrackIndices[0]];
                if (activeTrack) {
                    populateTagPanel(activeTrack, selectedTrackIndices);
                }
            }

            const afterSnapshot = createTracksSnapshot(targetIndices);
            pushUndoAction(`Filename to tags (${res.tracks.length} tracks)`, beforeSnapshot, afterSnapshot);
            updateStatus(`🪄 Parsed & saved tags from filename for ${res.tracks.length} track(s)!`);
        }
    })
    .catch(err => {
        console.error('Error parsing filename tags:', err);
        updateStatus(`❌ Error parsing filename: ${err}`);
    });
}

function executeSmartFix(mode = 'all') {
    if (selectedTrackIndices.length === 0) {
        updateStatus("⚠️ Please select one or more tracks from the table first.");
        return;
    }

    const autoLinkEnabled = document.getElementById('chkAutoLink') ? document.getElementById('chkAutoLink').checked : false;
    let targetIndices = [...selectedTrackIndices];

    if (autoLinkEnabled) {
        selectedTrackIndices.forEach(idx => {
            const pairs = getPairedTrackIndices(idx);
            pairs.forEach(pIdx => {
                if (!targetIndices.includes(pIdx)) {
                    targetIndices.push(pIdx);
                }
            });
        });
    }

    const filepaths = targetIndices.map(i => loadedTracks[i]?.filepath).filter(Boolean);
    if (filepaths.length === 0) return;

    const actionNames = {
        'all': 'Smart Fix Magic',
        'fix_title_capitalize': 'Fix Title Capitalize',
        'extract_publisher': 'Extract Publisher/Label',
        'format_artists': 'Format Artists & Sync Album Artist',
        'fix_mashups': 'Fix Mashups & Bootlegs',
        'title_to_album': 'Title to Clean Album',
        'smart_track_number': 'Smart Track Numbering (1/1, 2/2, 2/3, 3/3)',
        'strip_junk': 'Strip Junk Tags',
        'optimize_cover': 'Optimize Cover Artwork'
    };
    const actionLabel = actionNames[mode] || 'Smart Fix';

    if (mode === 'fix_title_capitalize') {
        executeFixTitleCapitalize();
        return;
    }

    const beforeSnapshot = createTracksSnapshot(targetIndices);
    updateStatus(`⚡ Running ${actionLabel} on ${filepaths.length} track(s)...`, true);

    const commentOverrides = {};
    const commentInput = document.getElementById('tagComment');
    const panelCommentVal = commentInput ? commentInput.value.trim() : '';
    if (panelDirtyFields.has('comment') && commentInput) {
        targetIndices.forEach(idx => {
            const fp = loadedTracks[idx]?.filepath;
            if (fp) commentOverrides[fp] = panelCommentVal;
        });
    }

    fetch('/api/smart_fix', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filepaths, mode, comment_overrides: commentOverrides })
    })
    .then(r => r.json())
    .then(res => {
        if (res.tracks && res.tracks.length > 0) {
            res.tracks.forEach(updatedTrack => {
                const normUpd = normFilepath(updatedTrack.filepath);
                const idx = loadedTracks.findIndex(t => normFilepath(t.filepath) === normUpd);
                if (idx !== -1) {
                    loadedTracks[idx] = updatedTrack;
                }
            });

            renderTable();

            if (selectedTrackIndices.length > 0) {
                const activeTrack = loadedTracks[selectedTrackIndices[0]];
                if (activeTrack) {
                    populateTagPanel(activeTrack, selectedTrackIndices);
                }
            }

            const afterSnapshot = createTracksSnapshot(targetIndices);
            pushUndoAction(`${actionLabel} (${res.tracks.length} tracks)`, beforeSnapshot, afterSnapshot);

            updateStatus(`✨ Applied ${actionLabel} to ${res.tracks.length} track(s) successfully!`);
        } else if (res.errors && res.errors.length > 0) {
            updateStatus(`⚠️ Smart Fix encountered issues: ${res.errors[0].error}`);
        }
    })
    .catch(err => {
        console.error('Smart fix error:', err);
        updateStatus(`❌ Smart fix error: ${err}`);
    });
}

// =========================================================================
// TITLE CAPITALIZATION ENGINE (WITH PRESERVED EXCEPTIONS)
// =========================================================================
function fixTitleCapitalizationString(title, customExceptions = null) {
    if (!title || typeof title !== 'string') return title;

    title = title.replace(/\bMash(?:up)?[- ]?(?:Up|Edit|Boot)\b/gi, 'Mashup');

    const defaultExceptions = [
        'EDMMARO', 'YuB', 'GIORGIONE',
        'VIP', 'RMX', 'B2B', 'DJ', 'MC', 'ID', 'EP', 'LP', 'OST',
        'II', 'III', 'IV', 'VI', 'VII', 'VIII', 'IX', 'XI', 'XII'
    ];
    const exceptions = [...defaultExceptions];
    if (Array.isArray(customExceptions)) {
        customExceptions.forEach(e => {
            if (e && !exceptions.includes(e)) exceptions.push(e);
        });
    }

    const excMap = {};
    exceptions.forEach(e => {
        excMap[e.toLowerCase()] = e;
    });

    function capWord(word) {
        if (!word) return word;
        const wLower = word.toLowerCase();
        if (excMap[wLower]) return excMap[wLower];

        // Apostrophe contraction / name check (handles both ' and ’)
        const match = word.match(/^([A-Za-z\u00C0-\u024F]+)(['’])([A-Za-z\u00C0-\u024F]+)$/);
        if (match) {
            const prefix = match[1];
            const apos = match[2];
            const suffix = match[3];
            const pLow = prefix.toLowerCase();
            const sLow = suffix.toLowerCase();

            if (excMap[wLower]) return excMap[wLower];

            if (['t', 's', 'm', 'd', 'll', 're', 've'].includes(sLow)) {
                return prefix.charAt(0).toUpperCase() + prefix.slice(1).toLowerCase() + apos + sLow;
            }
            if (['o', 'd', 'l', 'm', 'mc'].includes(pLow)) {
                return prefix.charAt(0).toUpperCase() + prefix.slice(1).toLowerCase() + apos + suffix.charAt(0).toUpperCase() + suffix.slice(1).toLowerCase();
            }
            return prefix.charAt(0).toUpperCase() + prefix.slice(1).toLowerCase() + apos + suffix.charAt(0).toUpperCase() + suffix.slice(1).toLowerCase();
        }

        if (wLower === 'n') return 'N';

        return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    }

    let res = title.replace(/[A-Za-z0-9\u00C0-\u024F]+(?:['’][A-Za-z0-9\u00C0-\u024F]+)*/g, (token) => {
        if (token.includes('-') && token.length > 1) {
            return token.split('-').map(capWord).join('-');
        }
        if (token.includes('/') && token.length > 1) {
            return token.split('/').map(capWord).join('/');
        }
        return capWord(token);
    });

    // Secondary check for multi-word or boundary exceptions sorted by length descending
    const sortedExc = [...exceptions].sort((a, b) => b.length - a.length);
    for (const exc of sortedExc) {
        const escaped = exc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp('\\b' + escaped + '\\b', 'gi');
        res = res.replace(re, exc);
    }

    return res;
}

function executeFixCase(field = 'title') {
    field = (field || 'title').toLowerCase();
    const exceptions = appConfig.title_case_exceptions || [
        'EDMMARO', 'YuB', 'GIORGIONE',
        'VIP', 'RMX', 'B2B', 'DJ', 'MC', 'ID', 'EP', 'LP', 'OST',
        'II', 'III', 'IV', 'VI', 'VII', 'VIII', 'IX', 'XI', 'XII'
    ];

    const fieldLabels = {
        'title': 'Title',
        'artist': 'Artist',
        'album_artist': 'Album Artist',
        'album': 'Album'
    };
    const fieldLabel = fieldLabels[field] || 'Title';

    // 1. Immediately update corresponding input field(s) in left Tag Panel
    let fieldUpdatedInPanel = false;
    if (field === 'title') {
        const titleInput = document.getElementById('tagTitle');
        if (titleInput && titleInput.value.trim()) {
            const fixed = fixTitleCapitalizationString(titleInput.value.trim(), exceptions);
            if (fixed !== titleInput.value) {
                titleInput.value = fixed;
                fieldUpdatedInPanel = true;
            }
        }
    } else if (field === 'album') {
        const albumInput = document.getElementById('tagAlbum');
        if (albumInput && albumInput.value.trim()) {
            const fixed = fixTitleCapitalizationString(albumInput.value.trim(), exceptions);
            if (fixed !== albumInput.value) {
                albumInput.value = fixed;
                fieldUpdatedInPanel = true;
            }
        }
    } else if (field === 'artist') {
        document.querySelectorAll('.artist-input-field').forEach(inp => {
            if (inp.value.trim()) {
                const fixed = fixTitleCapitalizationString(inp.value.trim(), exceptions);
                if (fixed !== inp.value) {
                    inp.value = fixed;
                    fieldUpdatedInPanel = true;
                }
            }
        });
    } else if (field === 'album_artist') {
        document.querySelectorAll('.album-artist-input-field').forEach(inp => {
            if (inp.value.trim()) {
                const fixed = fixTitleCapitalizationString(inp.value.trim(), exceptions);
                if (fixed !== inp.value) {
                    inp.value = fixed;
                    fieldUpdatedInPanel = true;
                }
            }
        });
    }

    // 2. If tracks are selected in the table, apply capitalization on disk & memory
    let targetIndices = [...selectedTrackIndices];
    if (targetIndices.length === 0 && contextTrackIndex >= 0 && contextTrackIndex < loadedTracks.length) {
        targetIndices = [contextTrackIndex];
    }

    if (targetIndices.length === 0) {
        if (fieldUpdatedInPanel) {
            updateStatus(`✨ Fixed ${fieldLabel} Capitalization in field`);
        } else {
            updateStatus(`ℹ️ ${fieldLabel} capitalization already up to date`);
        }
        return;
    }

    const autoLinkEnabled = document.getElementById('chkAutoLink') ? document.getElementById('chkAutoLink').checked : false;
    if (autoLinkEnabled) {
        selectedTrackIndices.forEach(idx => {
            const pairs = getPairedTrackIndices(idx);
            pairs.forEach(pIdx => {
                if (!targetIndices.includes(pIdx)) {
                    targetIndices.push(pIdx);
                }
            });
        });
    }

    const filepaths = targetIndices.map(i => loadedTracks[i]?.filepath).filter(Boolean);
    if (filepaths.length === 0) return;

    const beforeSnapshot = createTracksSnapshot(targetIndices);
    updateStatus(`🔤 Fixing ${fieldLabel} Capitalization on ${filepaths.length} track(s)...`, true);

    fetch('/api/fix_case', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filepaths, field, exceptions })
    })
    .then(r => r.json())
    .then(res => {
        if (res.tracks && res.tracks.length > 0) {
            res.tracks.forEach(updatedTrack => {
                const normUpd = normFilepath(updatedTrack.filepath);
                const idx = loadedTracks.findIndex(t => normFilepath(t.filepath) === normUpd);
                if (idx !== -1) {
                    loadedTracks[idx] = updatedTrack;
                }
            });

            renderTable();

            if (selectedTrackIndices.length > 0) {
                const activeTrack = loadedTracks[selectedTrackIndices[0]];
                if (activeTrack) {
                    populateTagPanel(activeTrack, selectedTrackIndices);
                }
            }

            const afterSnapshot = createTracksSnapshot(targetIndices);
            pushUndoAction(`Fix ${fieldLabel} Capitalize (${res.tracks.length} tracks)`, beforeSnapshot, afterSnapshot);

            updateStatus(`✨ Fixed ${fieldLabel} Capitalization on ${res.tracks.length} track(s) successfully!`);
        } else if (res.errors && res.errors.length > 0) {
            updateStatus(`⚠️ ${fieldLabel} capitalization encountered issues: ${res.errors[0].error}`);
        } else {
            updateStatus(`ℹ️ ${fieldLabel} capitalization is already up to date.`);
        }
    })
    .catch(err => {
        console.error(`Error fixing ${field} capitalization:`, err);
        updateStatus(`❌ Error fixing ${fieldLabel} capitalization: ${err}`);
    });
}

function executeFixTitleCapitalize() {
    executeFixCase('title');
}

function hideRenameSubmenu() {
    const menu = document.getElementById('renameSubmenu');
    if (menu) menu.classList.add('hidden');
}

const RENAME_PATTERN_LABELS = {
    'artist_title': 'Artist - Title',
    'all_artists_title': 'All Artists - Title',
    'track_title': '01 - Title',
    'track_artist_title': '01 - Artist - Title'
};

function updateRenamePatternUI(pattern) {
    const label = RENAME_PATTERN_LABELS[pattern] || 'Artist - Title';
    const badge = document.getElementById('badgeRenamePattern');
    if (badge) badge.innerText = label;

    document.querySelectorAll('#renameSubmenu [data-check]').forEach(icon => {
        const p = icon.getAttribute('data-check');
        if (p === pattern) {
            icon.classList.remove('opacity-0');
            icon.classList.add('opacity-100');
        } else {
            icon.classList.remove('opacity-100');
            icon.classList.add('opacity-0');
        }
    });

    const sel = document.getElementById('settingRenamePattern');
    if (sel) sel.value = pattern;
}

function setRenamePattern(pattern) {
    appConfig.rename_pattern = pattern;
    updateRenamePatternUI(pattern);
    const label = RENAME_PATTERN_LABELS[pattern] || pattern;
    updateStatus(`⚙️ Rename pattern set to: "${label}"`);

    fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(appConfig)
    }).catch(err => console.error('Error saving rename setting:', err));
}

function executeRenameFiles(forcedPattern = null) {
    if (selectedTrackIndices.length === 0) {
        updateStatus("⚠️ Please select one or more tracks to rename.");
        return;
    }

    const pattern = forcedPattern || appConfig.rename_pattern || 'artist_title';
    const patternLabel = RENAME_PATTERN_LABELS[pattern] || pattern;
    const autoLinkEnabled = document.getElementById('chkAutoLink') ? document.getElementById('chkAutoLink').checked : false;

    let targetIndices = [...selectedTrackIndices];
    if (autoLinkEnabled) {
        selectedTrackIndices.forEach(idx => {
            const pairs = getPairedTrackIndices(idx);
            pairs.forEach(pIdx => {
                if (!targetIndices.includes(pIdx)) {
                    targetIndices.push(pIdx);
                }
            });
        });
    }

    const selectedTracks = targetIndices.map(idx => loadedTracks[idx]).filter(Boolean);

    const beforeSnapshot = createTracksSnapshot(targetIndices);
    updateStatus(`⏳ Renaming ${selectedTracks.length} file(s) with "${patternLabel}"...`, true);

    const tracksPayload = selectedTracks.map(t => {
        const isLeftPanelActive = selectedTrackIndices.length === 1 && loadedTracks[selectedTrackIndices[0]].filepath === t.filepath;
        if (isLeftPanelActive) {
            return {
                filepath: t.filepath,
                tags: {
                    title: document.getElementById('tagTitle').value.trim(),
                    artist: getArtistValues(),
                    album: document.getElementById('tagAlbum').value.trim(),
                    year: document.getElementById('tagYear').value.trim(),
                    track: document.getElementById('tagTrack').value.trim()
                }
            };
        }
        return {
            filepath: t.filepath,
            tags: {
                title: t.title !== '-' ? t.title : '',
                artist: Array.isArray(t.artist) ? t.artist : (t.artist_disp !== '-' ? [t.artist_disp] : []),
                album: t.album !== '-' ? t.album : '',
                year: t.year !== '-' ? t.year : '',
                track: t.track !== '-' ? t.track : ''
            }
        };
    });

    fetch('/api/rename_tracks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tracks: tracksPayload, pattern: pattern })
    })
    .then(r => r.json())
    .then(res => {
        let renamedCount = 0;
        const updatedList = res.updated || res.results || [];
        if (updatedList.length > 0) {
            updatedList.forEach(item => {
                const idx = loadedTracks.findIndex(t => t.filepath.toLowerCase() === item.old_filepath.toLowerCase());
                if (idx !== -1) {
                    loadedTracks[idx] = item.track;
                    renamedCount++;
                }
                if (radioFile && radioFile.toLowerCase() === item.old_filepath.toLowerCase()) {
                    radioFile = item.new_filepath;
                    document.getElementById('radioZoneHint').innerText = `Loaded: ${item.track.filename}`;
                }
                const extIdx = extendedFiles.findIndex(p => p.toLowerCase() === item.old_filepath.toLowerCase());
                if (extIdx !== -1) {
                    extendedFiles[extIdx] = item.new_filepath;
                }
                // If currently playing audio was this track, update audio source cleanly
                const audio = document.getElementById('audioElement');
                if (audio && currentPlayingFilepath && currentPlayingFilepath.toLowerCase() === item.old_filepath.toLowerCase()) {
                    currentPlayingFilepath = item.new_filepath;
                    const wasPlaying = !audio.paused;
                    const prevTime = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
                    audio.src = `/api/audio?filepath=${encodeURIComponent(item.new_filepath)}&v=${Date.now()}`;
                    audio.addEventListener('loadedmetadata', () => {
                        if (prevTime > 0 && Number.isFinite(audio.duration)) {
                            audio.currentTime = Math.min(prevTime, audio.duration);
                        }
                        if (wasPlaying) {
                            const playPromise = audio.play();
                            if (playPromise && typeof playPromise.catch === 'function') {
                                playPromise.catch((err) => {
                                    if (err && err.name !== 'AbortError') console.warn('Audio play error:', err);
                                });
                            }
                        }
                    }, { once: true });
                    audio.load();
                }
            });
            renderTable();
            if (selectedTrackIndices.length > 0 && loadedTracks[selectedTrackIndices[0]]) {
                populateTagPanel(loadedTracks[selectedTrackIndices[0]], selectedTrackIndices);
            }
            const afterSnapshot = createTracksSnapshot(targetIndices);
            pushUndoAction(`Rename ${renamedCount} file(s) [${patternLabel}]`, beforeSnapshot, afterSnapshot);
            updateStatus(`🏷️ Successfully renamed ${renamedCount} file(s) using "${patternLabel}"!`, false);
        } else if (res.errors && res.errors.length > 0) {
            updateStatus(`❌ Rename failed: ${res.errors[0].error}`, false);
        } else {
            updateStatus(`ℹ️ File(s) are already matching "${patternLabel}".`, false);
        }
    })
    .catch(err => {
        console.error('Error renaming files:', err);
        updateStatus(`❌ Error renaming files: ${err}`, false);
    });
}

function setSelectedAsRadio() {
    if (selectedTrackIndices.length === 0) {
        updateStatus("⚠️ Please select an MP3 track first.");
        return;
    }
    const track = loadedTracks[selectedTrackIndices[0]];
    if (!track.filepath.toLowerCase().endsWith('.mp3')) {
        updateStatus("⚠️ Radio Edit source must be an MP3 file.");
        return;
    }

    radioFile = track.filepath;
    document.getElementById('radioZoneTitle').innerText = `📻 ${track.artist_disp} - ${track.title}`;
    document.getElementById('radioZoneHint').innerText = `Loaded: ${track.filename}`;
    checkAutoProcess();
}

function handleAutoTaggerPaths(rawFiles, type) {
    if (!rawFiles || rawFiles.length === 0) return;

    if (type === 'radio') {
        fetch('/api/load_tracks', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ file_paths: rawFiles })
        })
        .then(r => r.json())
        .then(res => {
            const mp3s = (res.tracks || []).filter(t => t.filepath.toLowerCase().endsWith('.mp3'));
            if (mp3s.length > 0) {
                const t = mp3s[0];
                radioFile = t.filepath;
                document.getElementById('radioZoneTitle').innerText = `📻 ${t.artist_disp} - ${t.title}`;
                document.getElementById('radioZoneHint').innerText = `Loaded: ${t.filename}`;
                addTracksToTable(res.tracks);
                checkAutoProcess();
            } else {
                updateStatus("⚠️ No valid MP3 file found in the dropped/selected item(s).");
            }
        })
        .catch(err => console.error('Error loading radio tracks:', err));
    } else {
        fetch('/api/load_tracks', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ file_paths: rawFiles })
        })
        .then(r => r.json())
        .then(res => {
            if (res.tracks && res.tracks.length > 0) {
                extendedFiles = res.tracks.map(t => t.filepath);
                document.getElementById('targetZoneTitle').innerText = `🎵 ${extendedFiles.length} Extended Target File(s)`;
                document.getElementById('targetZoneHint').innerText = `${extendedFiles.length} target(s) queued`;
                addTracksToTable(res.tracks);
                checkAutoProcess();
            }
        })
        .catch(err => console.error('Error loading target tracks:', err));
    }
}

function checkAutoProcess() {
    if (radioFile && extendedFiles.length > 0) {
        updateStatus("⏳ Auto-processing Extended Tracks...");
        document.getElementById('progressBar').style.width = '50%';
        fetch('/api/auto_tag', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ radio_file: radioFile, extended_files: extendedFiles })
        })
        .then(r => r.json())
        .then(res => {
            document.getElementById('progressBar').style.width = '100%';
            addTracksToTable(res.tracks || []);
            radioFile = null;
            extendedFiles = [];
            document.getElementById('radioZoneTitle').innerText = 'Radio Edit Source';
            document.getElementById('radioZoneHint').innerText = 'Drop MP3 Radio Edit here';
            document.getElementById('targetZoneTitle').innerText = 'Extended Targets';
            document.getElementById('targetZoneHint').innerText = 'Drop Target MP3 / FLAC / WAV files here';
            setTimeout(() => document.getElementById('progressBar').style.width = '0%', 1500);
            updateStatus("✅ Extended Mix auto-tagged with optimized artwork & moved/renamed!");
        });
    }
}

// Copy & Paste Tags
function copySelectedTags() {
    if (selectedTrackIndices.length === 0) return;
    const track = loadedTracks[selectedTrackIndices[0]];
    copiedTags = {
        title: track.title !== '-' ? track.title : '',
        artist: [...track.artist],
        album: track.album !== '-' ? track.album : '',
        year: track.year !== '-' ? track.year : '',
        track: track.track !== '-' ? track.track : '',
        genre: [...track.genre],
        comment: track.comment !== '-' ? track.comment : '',
        cover_b64: track.cover_b64
    };
    updateStatus(`📋 Copied tags from ${track.filename}`);
}

function pasteCopiedTags() {
    if (!copiedTags || selectedTrackIndices.length === 0) return;
    const tagsDict = {
        title: [copiedTags.title],
        artist: copiedTags.artist,
        album: [copiedTags.album],
        year: [copiedTags.year],
        track: [copiedTags.track],
        genre: copiedTags.genre,
        comment: copiedTags.comment
    };

    let promises = selectedTrackIndices.map(idx => {
        const track = loadedTracks[idx];
        return fetch('/api/save_tags', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ filepath: track.filepath, tags: tagsDict, cover_b64: copiedTags.cover_b64 })
        })
        .then(r => r.json())
        .then(res => {
            if (res.track) loadedTracks[idx] = res.track;
        });
    });

    Promise.all(promises).then(() => {
        renderTable();
        if (selectedTrackIndices.length > 0) populateTagPanel(loadedTracks[selectedTrackIndices[0]]);
        updateStatus(`📥 Pasted tags to ${selectedTrackIndices.length} track(s)!`);
    });
}

function removeSelectedTracks() {
    if (selectedTrackIndices.length === 0) return;
    loadedTracks = loadedTracks.filter((_, idx) => !selectedTrackIndices.includes(idx));
    selectedTrackIndices = [];
    renderTable();
    updateStatus("Removed selected track(s) from table");
}

// Sync Tags Between Paired Files (MP3 ↔ FLAC)
function syncPairedTracks(srcIdx) {
    if (srcIdx < 0 || srcIdx >= loadedTracks.length) return;
    const srcTrack = loadedTracks[srcIdx];
    const pairedIndices = getPairedTrackIndices(srcIdx);

    if (pairedIndices.length === 0) {
        updateStatus(`⚠️ No paired companion file found for ${srcTrack.filename}`);
        return;
    }

    const targetPaths = pairedIndices.map(idx => loadedTracks[idx].filepath);
    updateStatus(`🔗 Syncing tags from ${srcTrack.filename} to ${pairedIndices.length} paired file(s)...`);

    fetch('/api/sync_tags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source_filepath: srcTrack.filepath, target_filepaths: targetPaths })
    })
    .then(r => r.json())
    .then(res => {
        if (res.updated_targets) {
            res.updated_targets.forEach(updatedTrack => {
                const idx = loadedTracks.findIndex(t => t.filepath === updatedTrack.filepath);
                if (idx !== -1) {
                    loadedTracks[idx] = updatedTrack;
                }
            });
            renderTable();
            updateStatus(`✅ Synced tags to ${res.updated_targets.length} paired file(s)!`);
        }
    })
    .catch(err => console.error('Error syncing paired tags:', err));
}

let isConvertingAudio = false;

// FFmpeg Conversion Action with Status Bar Progress (Supports Multi-Selection & Ctrl+A)
async function convertSelectedTrack(targetFormat) {
    if (isConvertingAudio) {
        updateStatus("⚠️ Audio conversion is already in progress. Please wait...");
        return;
    }

    // Determine target tracks: if multiple tracks are selected and context track is among them, convert all selected!
    let targetIndices = [];
    if (selectedTrackIndices && selectedTrackIndices.length > 0) {
        if (contextTrackIndex === -1 || selectedTrackIndices.includes(contextTrackIndex)) {
            targetIndices = [...selectedTrackIndices];
        } else {
            targetIndices = [contextTrackIndex];
        }
    } else if (contextTrackIndex >= 0 && contextTrackIndex < loadedTracks.length) {
        targetIndices = [contextTrackIndex];
    }

    if (targetIndices.length === 0) return;

    // Filter candidate tracks
    const candidateTracks = targetIndices
        .map(idx => loadedTracks[idx])
        .filter(t => t && t.filepath);

    // Deduplicate by filepath
    const seenPaths = new Set();
    const tracksToProcess = [];
    for (const t of candidateTracks) {
        const pKey = t.filepath.toLowerCase();
        if (!seenPaths.has(pKey)) {
            seenPaths.add(pKey);
            tracksToProcess.push(t);
        }
    }

    if (tracksToProcess.length === 0) return;

    const toConvert = tracksToProcess.filter(t => (t.format || '').toLowerCase() !== targetFormat.toLowerCase());
    const alreadyTarget = tracksToProcess.filter(t => (t.format || '').toLowerCase() === targetFormat.toLowerCase());

    if (toConvert.length === 0) {
        const msg = tracksToProcess.length === 1
            ? `⚠️ File is already in ${targetFormat.toUpperCase()} format.`
            : `⚠️ All ${tracksToProcess.length} selected file(s) are already in ${targetFormat.toUpperCase()} format.`;
        updateStatus(msg);
        return;
    }

    isConvertingAudio = true;
    const totalCount = toConvert.length;
    let convertedCount = 0;
    const errors = [];

    setStatusProgress(5, true);

    for (let i = 0; i < totalCount; i++) {
        const track = toConvert[i];
        const stepPctBase = Math.round((i / totalCount) * 100);
        const stepPctTarget = Math.round(((i + 1) / totalCount) * 100);

        updateStatus(`⏳ [${i + 1}/${totalCount}] Converting ${track.filename} to ${targetFormat.toUpperCase()} with FFmpeg...`, true);
        setStatusProgress(stepPctBase, true);

        let curStepPct = stepPctBase;
        const progressInterval = setInterval(() => {
            if (curStepPct < stepPctTarget - 2) {
                curStepPct += 1;
                setStatusProgress(curStepPct, true);
            }
        }, 150);

        try {
            const resp = await fetch('/api/convert', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ filepath: track.filepath, format: targetFormat })
            });

            const text = await resp.text();
            clearInterval(progressInterval);

            let res;
            try {
                res = JSON.parse(text);
            } catch (e) {
                res = { error: `Server response (${resp.status}): ${text.substring(0, 120)}` };
            }

            if (res.track) {
                convertedCount++;
                const resPath = (res.track.filepath || '').toLowerCase();
                const existsIdx = loadedTracks.findIndex(t => (t.filepath || '').toLowerCase() === resPath);
                if (existsIdx === -1) {
                    loadedTracks.push(res.track);
                } else {
                    loadedTracks[existsIdx] = res.track;
                }
                renderTable();
            } else {
                errors.push({ filename: track.filename, error: res.error || 'Unknown error' });
                console.error(`Conversion error for ${track.filename}:`, res.error);
            }
        } catch (err) {
            clearInterval(progressInterval);
            errors.push({ filename: track.filename, error: err.message || String(err) });
            console.error(`Conversion error for ${track.filename}:`, err);
        }

        setStatusProgress(stepPctTarget, true);
    }

    isConvertingAudio = false;
    setStatusProgress(100, true);
    setTimeout(() => setStatusProgress(0, false), 2500);

    if (errors.length === 0) {
        let msg = `✅ Converted ${convertedCount} file(s) to ${targetFormat.toUpperCase()} successfully (Linked & Artwork Optimized)!`;
        if (alreadyTarget.length > 0) {
            msg += ` (${alreadyTarget.length} file(s) already in ${targetFormat.toUpperCase()})`;
        }
        updateStatus(msg, false);
    } else {
        if (totalCount === 1) {
            alert(`Conversion failed: ${errors[0].error}`);
            updateStatus(`❌ Conversion failed: ${errors[0].error}`, false);
        } else {
            updateStatus(`⚠️ Converted ${convertedCount}/${totalCount} file(s). ${errors.length} error(s). Check console.`, false);
        }
    }
}

// =========================================================================
let contextTrackIndex = -1;

function setupContextMenu() {
    const menu = document.getElementById('tableContextMenu');

    document.addEventListener('click', (e) => {
        if (!menu.contains(e.target)) {
            hideContextMenu();
        }
    });

    menu.querySelectorAll('.ctx-item').forEach(btn => {
        btn.addEventListener('click', () => {
            const action = btn.getAttribute('data-action');
            handleContextAction(action);
            hideContextMenu();
        });
    });
}

function onRowContextMenu(index, e) {
    e.preventDefault();
    contextTrackIndex = index;

    if (!selectedTrackIndices.includes(index)) {
        selectedTrackIndices = [index];
        renderTable();
        populateTagPanel(loadedTracks[index]);
    }

    const menu = document.getElementById('tableContextMenu');
    menu.classList.remove('hidden');

    const menuW = 230;
    const menuH = 400;
    let x = e.clientX;
    let y = e.clientY;

    if (x + menuW > window.innerWidth) x = window.innerWidth - menuW - 10;
    if (y + menuH > window.innerHeight) y = window.innerHeight - menuH - 10;

    menu.style.left = `${Math.max(10, x)}px`;
    menu.style.top = `${Math.max(10, y)}px`;
}

function hideContextMenu() {
    const menu = document.getElementById('tableContextMenu');
    if (menu) menu.classList.add('hidden');
}

function handleContextAction(action) {
    if (contextTrackIndex < 0 || contextTrackIndex >= loadedTracks.length) return;
    const track = loadedTracks[contextTrackIndex];

    switch (action) {
        case 'smart-fix':
            executeSmartFix('all');
            break;
        case 'fix-title-capitalize':
            executeFixTitleCapitalize();
            break;
        case 'extended-tags':
            openExtendedTagsModal(contextTrackIndex);
            break;
        case 'sync-paired':
            syncPairedTracks(contextTrackIndex);
            break;
        case 'convert-mp3':
            convertSelectedTrack('mp3');
            break;
        case 'convert-flac':
            convertSelectedTrack('flac');
            break;
        case 'play':
            playTrack(track);
            break;
        case 'spek':
            currentSpekTrack = track.filepath;
            document.getElementById('spekModal').classList.remove('hidden');
            loadSpekSpectrogram(currentSpekTrack, document.getElementById('spekPalette').value);
            break;
        case 'set-radio':
            setSelectedAsRadio();
            break;
        case 'fn-to-tag':
            fillTagsFromFilename();
            break;
        case 'rename-files':
            executeRenameFiles();
            break;
        case 'copy-tags':
            copySelectedTags();
            break;
        case 'paste-tags':
            pasteCopiedTags();
            break;
        case 'remove':
            removeSelectedTracks();
            break;
    }
}

// =========================================================================
// MP3TAG STYLE "EXTENDED TAGS" MODAL CONTROLLER
// =========================================================================
function setupExtendedTagsModal() {
    document.getElementById('btnCloseExtTags').addEventListener('click', closeExtendedTagsModal);
    document.getElementById('btnExtCancel').addEventListener('click', closeExtendedTagsModal);
    document.getElementById('btnExtOk').addEventListener('click', saveExtendedTagsChanges);

    document.getElementById('btnExtPrevTrack').addEventListener('click', () => {
        if (loadedTracks.length === 0) return;
        const prevIdx = (extCurrentTrackIndex - 1 + loadedTracks.length) % loadedTracks.length;
        openExtendedTagsModal(prevIdx);
    });

    document.getElementById('btnExtNextTrack').addEventListener('click', () => {
        if (loadedTracks.length === 0) return;
        const nextIdx = (extCurrentTrackIndex + 1) % loadedTracks.length;
        openExtendedTagsModal(nextIdx);
    });

    document.getElementById('btnExtAddTag').addEventListener('click', () => openExtTagEditModal(-1));
    document.getElementById('btnExtEditTag').addEventListener('click', () => {
        if (extSelectedTagIndex >= 0) openExtTagEditModal(extSelectedTagIndex);
        else updateStatus("⚠️ Please select a tag field to edit");
    });
    document.getElementById('btnExtDelTag').addEventListener('click', deleteSelectedExtTag);

    document.getElementById('btnExtEditTagOk').addEventListener('click', applyExtTagEdit);
    document.getElementById('btnExtEditTagCancel').addEventListener('click', () => {
        closeAllAutocomplete();
        document.getElementById('extEditTagModal').classList.add('hidden');
    });

    const btnExtAddVal = document.getElementById('btnExtAddValueRow');
    if (btnExtAddVal) {
        btnExtAddVal.addEventListener('click', () => {
            const container = document.getElementById('extEditValuesContainer');
            if (container) {
                const newRow = createExtValueRow('');
                container.appendChild(newRow);
                const inp = newRow.querySelector('.ext-val-input');
                if (inp) inp.focus();
            }
        });
    }

    const extFieldInput = document.getElementById('extEditFieldInput');
    if (extFieldInput) {
        attachCoolTagFieldAutocomplete(extFieldInput);
    }

    document.getElementById('btnExtAddCover').addEventListener('click', async () => {
        if (window.pywebview && window.pywebview.api && window.pywebview.api.open_image) {
            try {
                const imgPaths = await window.pywebview.api.open_image();
                if (imgPaths && imgPaths.length > 0) {
                    loadExtCoverFromPath(imgPaths[0]);
                    return;
                }
            } catch (err) {
                console.error('Error opening image:', err);
            }
        }
        document.getElementById('coverFileInput').click();
    });

    document.getElementById('btnExtOptimizeCover').addEventListener('click', () => {
        if (!extCoverB64 || extDeleteCover) {
            alert("No cover art to optimize.");
            return;
        }
        fetch('/api/optimize_cover', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ cover_b64: extCoverB64 })
        })
        .then(r => r.json())
        .then(res => {
            if (res.image_b64) {
                extCoverB64 = res.image_b64;
                if (extCurrentMetadata && extCurrentMetadata.covers && extCurrentMetadata.covers.length > 0) {
                    extCurrentMetadata.covers[0].width = res.width;
                    extCurrentMetadata.covers[0].height = res.height;
                    extCurrentMetadata.covers[0].size_kb = res.size_kb;
                    extCurrentMetadata.covers[0].mime = 'image/jpeg';
                    extCurrentMetadata.covers[0].image_b64 = res.image_b64;
                }
                renderExtCoverDetails();
                updateStatus(`⚡ Extended cover optimized: ${res.width}x${res.height} JPEG, ${res.size_kb} KB!`);
            }
        });
    });

    document.getElementById('btnExtSaveCover').addEventListener('click', exportExtCoverImage);
    document.getElementById('btnExtDelCover').addEventListener('click', deleteExtCoverArt);
}

function openExtendedTagsModal(trackIndex) {
    if (trackIndex < 0 || trackIndex >= loadedTracks.length) return;
    extCurrentTrackIndex = trackIndex;
    extSelectedTagIndex = -1;
    extDeleteCover = false;

    const track = loadedTracks[trackIndex];
    document.getElementById('extModalTitle').innerText = `Tags - ${track.format} (${track.format}) - ${track.filepath}`;
    document.getElementById('extendedTagsModal').classList.remove('hidden');

    fetch('/api/extended_tags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filepath: track.filepath })
    })
    .then(r => r.json())
    .then(meta => {
        extCurrentMetadata = meta;
        extCoverB64 = (meta.covers && meta.covers.length > 0) ? meta.covers[0].image_b64 : null;
        renderExtMetaTable();
        renderExtCoverDetails();
    })
    .catch(err => console.error('Error loading extended tags:', err));
}

function closeExtendedTagsModal() {
    document.getElementById('extendedTagsModal').classList.add('hidden');
    document.getElementById('extEditTagModal').classList.add('hidden');
}

function renderExtMetaTable() {
    const tbody = document.getElementById('extMetaTableBody');
    tbody.innerHTML = '';

    if (!extCurrentMetadata || !extCurrentMetadata.tags || extCurrentMetadata.tags.length === 0) {
        tbody.innerHTML = `<tr><td colspan="2" class="text-center text-slate-500 py-8">No metadata tags found. Click + to add.</td></tr>`;
        return;
    }

    extCurrentMetadata.tags.forEach((item, idx) => {
        const tr = document.createElement('tr');
        if (idx === extSelectedTagIndex) {
            tr.classList.add('selected');
        }

        const tdField = document.createElement('td');
        tdField.className = 'py-1.5 px-3 font-mono font-bold text-m3primary truncate border-r border-[#21232e]';
        tdField.innerText = item.field;

        const tdVal = document.createElement('td');
        tdVal.className = 'py-1.5 px-3 truncate text-slate-200';
        tdVal.innerText = item.value;

        tr.appendChild(tdField);
        tr.appendChild(tdVal);

        tr.onclick = () => {
            extSelectedTagIndex = idx;
            renderExtMetaTable();
        };

        tr.ondblclick = () => {
            openExtTagEditModal(idx);
        };

        tbody.appendChild(tr);
    });
}

function renderExtCoverDetails() {
    const imgEl = document.getElementById('extCoverImg');
    const placeholder = document.getElementById('extCoverPlaceholder');
    const mimeEl = document.getElementById('extCoverMime');
    const dimsEl = document.getElementById('extCoverDims');
    const sizeEl = document.getElementById('extCoverSize');
    const typeEl = document.getElementById('extCoverType');
    const legendEl = document.getElementById('extCoverLegend');

    if (extCoverB64 && !extDeleteCover) {
        imgEl.src = extCoverB64;
        imgEl.classList.remove('hidden');
        placeholder.classList.add('hidden');

        const covInfo = (extCurrentMetadata && extCurrentMetadata.covers && extCurrentMetadata.covers[0]) || {};
        mimeEl.innerText = 'image/jpeg';
        dimsEl.innerText = (covInfo.width && covInfo.height) ? `${covInfo.width}x${covInfo.height}` : '1400x1400';
        sizeEl.innerText = covInfo.size_kb ? `${covInfo.size_kb} KB` : '< 700 KB';
        typeEl.innerText = covInfo.type || 'Front Cover';
        legendEl.innerText = 'Cover 1/1';
    } else {
        imgEl.classList.add('hidden');
        placeholder.classList.remove('hidden');
        mimeEl.innerText = 'No Cover Art';
        dimsEl.innerText = '-';
        sizeEl.innerText = '-';
        typeEl.innerText = '-';
        legendEl.innerText = 'Cover 0/0';
    }
}

function splitExtTagValues(val) {
    if (val === null || val === undefined) return [''];
    const str = String(val);
    if (!str.trim()) return [''];
    
    // Check for null characters \0
    if (str.includes('\0')) {
        const parts = str.split('\0').map(s => s.trim()).filter(s => s.length > 0);
        return parts.length > 0 ? parts : [''];
    }
    // Check for standard " / "
    if (str.includes(' / ')) {
        const parts = str.split(' / ').map(s => s.trim()).filter(s => s.length > 0);
        return parts.length > 0 ? parts : [''];
    }
    // Check for Mp3tag multiple "\\"
    if (str.includes('\\\\')) {
        const parts = str.split('\\\\').map(s => s.trim()).filter(s => s.length > 0);
        return parts.length > 0 ? parts : [''];
    }
    // Check for newlines
    if (str.includes('\n')) {
        const parts = str.split('\n').map(s => s.trim()).filter(s => s.length > 0);
        return parts.length > 0 ? parts : [''];
    }
    return [str];
}

function createExtValueRow(val = '') {
    const row = document.createElement('div');
    row.className = 'ext-value-row flex items-center gap-1.5 w-full min-w-0';

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'input-m3 ext-val-input flex-1 min-w-0 font-mono text-xs';
    input.placeholder = 'Tag value...';
    input.value = val;

    input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            const newRow = createExtValueRow('');
            row.after(newRow);
            const inp = newRow.querySelector('.ext-val-input');
            if (inp) inp.focus();
        }
    });

    const btnAdd = document.createElement('button');
    btnAdd.type = 'button';
    btnAdd.className = 'btn btn-secondary px-2 py-1 text-xs text-blue-400 hover:text-blue-300 shrink-0';
    btnAdd.title = 'Add value row below (Enter)';
    btnAdd.innerHTML = '<i class="fa-solid fa-plus text-[10px]"></i>';
    btnAdd.onclick = () => {
        const newRow = createExtValueRow('');
        row.after(newRow);
        const inp = newRow.querySelector('.ext-val-input');
        if (inp) inp.focus();
    };

    const btnDel = document.createElement('button');
    btnDel.type = 'button';
    btnDel.className = 'btn btn-secondary px-2 py-1 text-xs text-rose-400 hover:text-rose-300 shrink-0';
    btnDel.title = 'Remove value';
    btnDel.innerHTML = '<i class="fa-solid fa-minus text-[10px]"></i>';
    btnDel.onclick = () => {
        const container = document.getElementById('extEditValuesContainer');
        if (container && container.children.length > 1) {
            row.remove();
        } else {
            input.value = '';
            input.focus();
        }
    };

    row.appendChild(input);
    row.appendChild(btnAdd);
    row.appendChild(btnDel);
    return row;
}

function openExtTagEditModal(tagIdx) {
    extEditingTagIndex = tagIdx;
    const titleEl = document.getElementById('extEditTagTitle');
    const fieldInput = document.getElementById('extEditFieldInput');
    const container = document.getElementById('extEditValuesContainer');
    if (!container) return;
    container.innerHTML = '';

    if (tagIdx >= 0 && extCurrentMetadata.tags[tagIdx]) {
        const item = extCurrentMetadata.tags[tagIdx];
        titleEl.innerHTML = `<i class="fa-solid fa-pencil text-blue-400"></i> Edit Tag Field`;
        fieldInput.value = item.field;
        const vals = splitExtTagValues(item.value);
        vals.forEach(v => container.appendChild(createExtValueRow(v)));
    } else {
        titleEl.innerHTML = `<i class="fa-solid fa-plus text-emerald-400"></i> Add Tag Field`;
        fieldInput.value = '';
        container.appendChild(createExtValueRow(''));
    }

    document.getElementById('extEditTagModal').classList.remove('hidden');
    const firstInput = container.querySelector('.ext-val-input');
    if (fieldInput.value && firstInput) {
        firstInput.focus();
    } else {
        fieldInput.focus();
    }
}

function applyExtTagEdit() {
    const field = document.getElementById('extEditFieldInput').value.trim().toUpperCase();
    const container = document.getElementById('extEditValuesContainer');
    const inputs = container ? Array.from(container.querySelectorAll('.ext-val-input')) : [];
    const vals = inputs.map(i => i.value.trim()).filter(v => v.length > 0);
    const value = vals.join(' / ');

    if (!field) {
        alert("Please specify a tag field name.");
        return;
    }

    if (!extCurrentMetadata.tags) extCurrentMetadata.tags = [];

    if (extEditingTagIndex >= 0) {
        extCurrentMetadata.tags[extEditingTagIndex] = { field, value };
    } else {
        extCurrentMetadata.tags.push({ field, value });
    }

    extCurrentMetadata.tags.sort((a, b) => a.field.localeCompare(b.field));
    extSelectedTagIndex = extCurrentMetadata.tags.findIndex(t => t.field === field);

    document.getElementById('extEditTagModal').classList.add('hidden');
    renderExtMetaTable();
}

function deleteSelectedExtTag() {
    if (extSelectedTagIndex >= 0 && extCurrentMetadata.tags) {
        extCurrentMetadata.tags.splice(extSelectedTagIndex, 1);
        if (extSelectedTagIndex >= extCurrentMetadata.tags.length) {
            extSelectedTagIndex = extCurrentMetadata.tags.length - 1;
        }
        renderExtMetaTable();
    }
}

function loadExtCoverFromPath(filepath) {
    fetch('/api/image_to_b64', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filepath })
    })
    .then(r => r.json())
    .then(res => {
        if (res.image_b64) {
            extCoverB64 = res.image_b64;
            extDeleteCover = false;
            
            const img = new Image();
            img.onload = () => {
                const approxKb = Math.round(res.image_b64.length * 0.75 / 1024);
                extCurrentMetadata.covers = [{
                    mime: 'image/jpeg',
                    width: img.naturalWidth,
                    height: img.naturalHeight,
                    size_kb: approxKb,
                    type: 'Front Cover',
                    image_b64: extCoverB64
                }];
                renderExtCoverDetails();
            };
            img.src = res.image_b64;
        }
    });
}

function exportExtCoverImage() {
    if (!extCoverB64 || extDeleteCover) {
        alert("No cover art to export.");
        return;
    }
    const a = document.createElement('a');
    a.href = extCoverB64;
    a.download = `cover_${getFilenameStem(extCurrentMetadata.filename)}.jpg`;
    a.click();
}

function deleteExtCoverArt() {
    extDeleteCover = true;
    extCoverB64 = null;
    if (extCurrentMetadata) extCurrentMetadata.covers = [];
    renderExtCoverDetails();
}

function saveExtendedTagsChanges() {
    if (!extCurrentMetadata || extCurrentTrackIndex < 0) return;

    const filepath = extCurrentMetadata.filepath;
    const tags = extCurrentMetadata.tags || [];
    const cover_b64 = extCoverB64;
    const delete_cover = extDeleteCover;

    updateStatus("⏳ Saving extended tags...");

    fetch('/api/save_extended_tags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filepath, tags, cover_b64, delete_cover })
    })
    .then(r => r.json())
    .then(res => {
        if (res.track) {
            loadedTracks[extCurrentTrackIndex] = res.track;
        }

        const autoLinkEnabled = document.getElementById('chkAutoLink').checked;
        if (autoLinkEnabled) {
            const pairs = getPairedTrackIndices(extCurrentTrackIndex);
            if (pairs.length > 0) {
                const targetPaths = pairs.map(p => loadedTracks[p].filepath);
                fetch('/api/sync_tags', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ source_filepath: filepath, target_filepaths: targetPaths })
                })
                .then(r => r.json())
                .then(syncRes => {
                    if (syncRes.updated_targets) {
                        syncRes.updated_targets.forEach(tgt => {
                            const idx = loadedTracks.findIndex(t => t.filepath === tgt.filepath);
                            if (idx !== -1) loadedTracks[idx] = tgt;
                        });
                        renderTable();
                    }
                });
            }
        }

        renderTable();
        if (selectedTrackIndices.includes(extCurrentTrackIndex)) {
            populateTagPanel(loadedTracks[extCurrentTrackIndex]);
        }
        closeExtendedTagsModal();
        updateStatus(`💾 Extended tags saved successfully to ${extCurrentMetadata.filename}!`);
    })
    .catch(err => console.error('Error saving extended tags:', err));
}

// Waveform Audio Player Logic
function initWaveformCanvas() {
    const canvas = document.getElementById('waveformCanvas');
    if (!canvas) return;
    const width = canvas.offsetWidth || 500;
    const height = canvas.offsetHeight || 36;
    canvas.width = width;
    canvas.height = height;

    generateDummyWaveformPeaks(120);
    drawWaveformCanvas(0);
}

function generateDummyWaveformPeaks(count) {
    currentWaveformPeaks = [];
    for (let i = 0; i < count; i++) {
        const val = 0.2 + Math.random() * 0.75;
        currentWaveformPeaks.push(val);
    }
}

function drawWaveformCanvas(progressPct = 0) {
    const canvas = document.getElementById('waveformCanvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;

    ctx.clearRect(0, 0, w, h);

    const barWidth = 3;
    const barGap = 1.5;
    const totalBars = Math.floor(w / (barWidth + barGap));

    if (currentWaveformPeaks.length === 0) generateDummyWaveformPeaks(totalBars);

    const activeBarIndex = Math.floor(totalBars * progressPct);

    const accentHex = currentPlayerTheme ? currentPlayerTheme.accentHex : '#60A5FA';
    const accentLightHex = currentPlayerTheme ? currentPlayerTheme.accentLightHex : '#93C5FD';
    const unplayedHex = currentPlayerTheme ? currentPlayerTheme.unplayedHex : 'rgba(255, 255, 255, 0.18)';

    for (let i = 0; i < totalBars; i++) {
        const peakIdx = Math.floor((i / totalBars) * currentWaveformPeaks.length);
        const peak = currentWaveformPeaks[peakIdx] || 0.3;
        const barHeight = Math.max(4, peak * (h - 6));
        const x = i * (barWidth + barGap);
        const y = (h - barHeight) / 2;

        if (i <= activeBarIndex) {
            const grad = ctx.createLinearGradient(0, y, 0, y + barHeight);
            grad.addColorStop(0, accentLightHex);
            grad.addColorStop(1, accentHex);
            ctx.fillStyle = grad;
        } else {
            ctx.fillStyle = unplayedHex;
        }
        ctx.beginPath();
        ctx.roundRect(x, y, barWidth, barHeight, 1.5);
        ctx.fill();
    }
}

function updateWaveformProgress() {
    const audio = document.getElementById('audioElement');
    const progressEl = document.getElementById('waveformProgress');
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
        const pct = audio.currentTime / audio.duration;
        if (progressEl) progressEl.style.width = `${pct * 100}%`;
        const curStr = formatTime(audio.currentTime);
        const durStr = formatTime(audio.duration);
        document.getElementById('playerTime').innerText = `${curStr} / ${durStr}`;
        drawWaveformCanvas(pct);
    }
}

function playTrack(track) {
    const audio = document.getElementById('audioElement');
    currentPlayingFilepath = track.filepath;
    audio.src = `/api/audio?filepath=${encodeURIComponent(track.filepath)}&v=${Date.now()}`;
    audio.load();
    const playPromise = audio.play();
    if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch((err) => {
            if (err && err.name !== 'AbortError') console.warn('Audio play error:', err);
        });
    }

    document.getElementById('iconPlay').classList.add('hidden');
    document.getElementById('iconPause').classList.remove('hidden');
    document.getElementById('playerTrackTitle').innerText = track.title !== '-' ? track.title : track.filename;
    document.getElementById('playerArtistTitle').innerText = track.artist_disp !== '-' ? track.artist_disp : track.filename;

    currentPlayingCoverB64 = track.cover_b64 || null;
    if (track.cover_b64) {
        document.getElementById('playerCoverThumb').src = track.cover_b64;
        document.getElementById('playerCoverThumb').classList.remove('hidden');
        document.getElementById('playerCoverPlaceholder').classList.add('hidden');
    } else {
        document.getElementById('playerCoverThumb').classList.add('hidden');
        document.getElementById('playerCoverPlaceholder').classList.remove('hidden');
    }
    updatePlayerBlurredBg(track.cover_b64 || null);
    updatePlayerMaterialTheme(track.cover_b64 || null);

    generateDummyWaveformPeaks(120);
    drawWaveformCanvas(0);
    updateStatus(`Playing: ${track.filename}`);
}

function togglePlayPause() {
    const audio = document.getElementById('audioElement');
    if (!audio.src) {
        if (selectedTrackIndices.length > 0) {
            playTrack(loadedTracks[selectedTrackIndices[0]]);
        }
        return;
    }

    if (audio.paused) {
        const playPromise = audio.play();
        if (playPromise && typeof playPromise.catch === 'function') {
            playPromise.catch((err) => {
                if (err && err.name !== 'AbortError') console.warn('Audio play error:', err);
            });
        }
        document.getElementById('iconPlay').classList.add('hidden');
        document.getElementById('iconPause').classList.remove('hidden');
    } else {
        audio.pause();
        document.getElementById('iconPlay').classList.remove('hidden');
        document.getElementById('iconPause').classList.add('hidden');
    }
}

function stopPlayer() {
    const audio = document.getElementById('audioElement');
    audio.pause();
    audio.currentTime = 0;
    document.getElementById('iconPlay').classList.remove('hidden');
    document.getElementById('iconPause').classList.add('hidden');
    updateWaveformProgress();
}

function formatTime(secs) {
    const m = Math.floor(secs / 60);
    const s = Math.floor(secs % 60);
    return `${m}:${s < 10 ? '0' : ''}${s}`;
}

// Spek Modal
function openSpekFromSelected() {
    if (selectedTrackIndices.length === 0) {
        updateStatus("⚠️ Please select a track from the table first.");
        return;
    }
    const track = loadedTracks[selectedTrackIndices[0]];
    currentSpekTrack = track.filepath;
    document.getElementById('spekModal').classList.remove('hidden');
    loadSpekSpectrogram(currentSpekTrack, document.getElementById('spekPalette').value);
}

function loadSpekSpectrogram(filepath, palette) {
    document.getElementById('spekLoading').classList.remove('hidden');
    document.getElementById('spekImage').classList.add('hidden');
    fetch('/api/spek', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filepath, palette })
    })
    .then(r => r.json())
    .then(res => {
        document.getElementById('spekTitle').innerHTML = `<i class="fa-solid fa-chart-simple text-purple-400 mr-2"></i> ... - ${res.filename || 'Spectrogram'}   spek 0.8.5`;
        if (res.stream_info) {
            const infoEl = document.getElementById('spekInfo');
            if (infoEl) infoEl.textContent = res.stream_info;
        }
        const img = document.getElementById('spekImage');
        if (res.image_b64) {
            img.src = res.image_b64;
            img.classList.remove('hidden');
        } else {
            img.src = '';
            img.classList.add('hidden');
            updateStatus("⚠️ Could not generate spectrogram for this audio file.");
        }
        document.getElementById('spekLoading').classList.add('hidden');
    })
    .catch(err => {
        console.error('Spek loading error:', err);
        document.getElementById('spekLoading').classList.add('hidden');
        updateStatus("⚠️ Failed to load spectrogram.");
    });
}

function closeSpekModal() {
    document.getElementById('spekModal').classList.add('hidden');
}

function copySpekImage() {
    const img = document.getElementById('spekImage');
    if (!img.src) return;
    fetch(img.src)
        .then(r => r.blob())
        .then(blob => {
            navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
            alert("Spectrogram image copied to clipboard! 📋");
        });
}

function saveSpekImage() {
    const img = document.getElementById('spekImage');
    if (!img.src) return;
    const a = document.createElement('a');
    a.href = img.src;
    a.download = 'spek_spectrogram.png';
    a.click();
}

function updateStatus(msg, isBusy = false) {
    const statusText = document.getElementById('statusText');
    const statusIcon = document.getElementById('statusIcon');
    const statusSpinner = document.getElementById('statusSpinner');
    
    if (statusText) statusText.innerText = msg;
    if (isBusy) {
        if (statusSpinner) statusSpinner.classList.remove('hidden');
        if (statusIcon) statusIcon.classList.add('hidden');
    } else {
        if (statusSpinner) statusSpinner.classList.add('hidden');
        if (statusIcon) statusIcon.classList.remove('hidden');
    }
}

function setStatusProgress(percent, visible = true) {
    const container = document.getElementById('statusProgressContainer');
    const bar = document.getElementById('statusBarProgress');
    const pct = document.getElementById('statusProgressPct');
    if (!container || !bar) return;

    if (visible && percent >= 0) {
        container.classList.remove('hidden');
        const clamped = Math.max(0, Math.min(100, Math.round(percent)));
        bar.style.width = `${clamped}%`;
        if (pct) pct.innerText = `${clamped}%`;
    } else {
        container.classList.add('hidden');
        bar.style.width = '0%';
        if (pct) pct.innerText = '0%';
    }
}

// --- Auto-Updater Status & What's New Changelog Modal ---
let updatePollTimer = null;

function setupUpdateChecker() {
    const btnCheck = document.getElementById('btnCheckUpdates');
    const btnClose = document.getElementById('btnCloseChangelogModal');
    const btnAck = document.getElementById('btnAckChangelog');
    const modal = document.getElementById('changelogModal');

    if (btnCheck) {
        btnCheck.addEventListener('click', triggerManualUpdateCheck);
    }
    if (btnClose) {
        btnClose.addEventListener('click', dismissChangelogModal);
    }
    if (btnAck) {
        btnAck.addEventListener('click', dismissChangelogModal);
    }
    if (modal) {
        modal.addEventListener('click', (e) => {
            if (e.target === modal) dismissChangelogModal();
        });
    }

    // Check current status on launch (displays What's New modal if slot just flipped)
    refreshUpdateStatus(true);
    // Pick up background GitHub Release staging result shortly after boot
    setTimeout(() => refreshUpdateStatus(false), 9000);
}

function escapeHtmlForChangelog(str) {
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function renderChangelogInline(escapedLine) {
    return escapedLine
        .replace(/`([^`]+)`/g, '<code class="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-700/70 text-sky-300 font-mono text-[11px]">$1</code>')
        .replace(/\*\*([^*]+)\*\*/g, '<strong class="text-white font-semibold">$1</strong>')
        .replace(/(https:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer" class="text-blue-400 hover:underline">$1</a>');
}

function renderChangelogMarkdown(mdText) {
    const raw = (mdText || 'Bug fixes and performance improvements.').trim();
    const lines = raw.split(/\r?\n/);
    const htmlParts = [];
    let inList = false;

    const closeList = () => {
        if (inList) {
            htmlParts.push('</ul>');
            inList = false;
        }
    };

    for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) {
            closeList();
            continue;
        }
        const escaped = escapeHtmlForChangelog(line);
        if (line.startsWith('### ')) {
            closeList();
            htmlParts.push(`<h4 class="font-outfit text-xs font-bold text-sky-300 mt-2 mb-0.5">${renderChangelogInline(escapeHtmlForChangelog(line.slice(4)))}</h4>`);
        } else if (line.startsWith('## ')) {
            closeList();
            htmlParts.push(`<h3 class="font-outfit text-[13px] font-bold text-white mt-2.5 mb-0.5">${renderChangelogInline(escapeHtmlForChangelog(line.slice(3)))}</h3>`);
        } else if (line.startsWith('# ')) {
            closeList();
            htmlParts.push(`<h3 class="font-outfit text-sm font-bold text-white mt-2 mb-1">${renderChangelogInline(escapeHtmlForChangelog(line.slice(2)))}</h3>`);
        } else if (/^[-*•]\s+/.test(line)) {
            if (!inList) {
                htmlParts.push('<ul class="list-disc pl-5 flex flex-col gap-1 text-slate-300">');
                inList = true;
            }
            const itemText = line.replace(/^[-*•]\s+/, '');
            htmlParts.push(`<li>${renderChangelogInline(escapeHtmlForChangelog(itemText))}</li>`);
        } else {
            closeList();
            htmlParts.push(`<p class="text-slate-300">${renderChangelogInline(escaped)}</p>`);
        }
    }
    closeList();
    return htmlParts.join('\n');
}

function showChangelogModal(changelog) {
    const modal = document.getElementById('changelogModal');
    if (!modal || !changelog) return;

    const verBadge = document.getElementById('changelogVersionBadge');
    const titleEl = document.getElementById('changelogReleaseTitle');
    const dateEl = document.getElementById('changelogReleaseDate');
    const bodyEl = document.getElementById('changelogModalBody');
    const linkEl = document.getElementById('changelogGithubLink');

    if (verBadge) verBadge.innerText = `v${changelog.version || ''}`;
    if (titleEl) titleEl.innerText = changelog.title || 'Release Notes';
    if (dateEl) {
        if (changelog.published_at) {
            const d = new Date(changelog.published_at);
            dateEl.innerText = Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString();
        } else {
            dateEl.innerText = '';
        }
    }
    if (bodyEl) bodyEl.innerHTML = renderChangelogMarkdown(changelog.body);
    if (linkEl && changelog.html_url) linkEl.href = changelog.html_url;

    modal.classList.remove('hidden');
}

function dismissChangelogModal() {
    const modal = document.getElementById('changelogModal');
    if (modal) modal.classList.add('hidden');
    fetch('/api/update_ack_changelog', { method: 'POST' }).catch(() => {});
}

function applyUpdateStatusUI(info, isInitial) {
    if (!info) return;
    const versionBadge = document.getElementById('settingsVersionBadge');
    const statusEl = document.getElementById('settingsUpdateStatus');

    if (versionBadge && info.current_version) {
        const slotTag = info.is_managed_install && info.active_slot ? ` • ${info.active_slot.replace('_', ' ').toUpperCase()}` : '';
        versionBadge.innerText = `v${info.current_version}${slotTag}`;
    }

    if (statusEl) {
        const st = info.state || 'idle';
        if (st === 'checking') {
            statusEl.innerText = 'Checking GitHub Releases...';
            statusEl.className = 'text-[10px] text-sky-400 font-mono text-right max-w-[200px] truncate';
        } else if (st === 'downloading') {
            statusEl.innerText = `Downloading v${info.latest_version || ''}...`;
            statusEl.className = 'text-[10px] text-amber-300 font-mono text-right max-w-[200px] truncate';
        } else if (st === 'installing_deps') {
            statusEl.innerText = 'Updating dependencies...';
            statusEl.className = 'text-[10px] text-amber-300 font-mono text-right max-w-[200px] truncate';
        } else if (st === 'staged') {
            statusEl.innerText = `Ready: v${info.pending_version} (applies on restart)`;
            statusEl.className = 'text-[10px] text-emerald-400 font-mono text-right max-w-[200px] truncate';
        } else if (st === 'update_available') {
            statusEl.innerText = `Update available: v${info.latest_version}`;
            statusEl.className = 'text-[10px] text-emerald-400 font-mono text-right max-w-[200px] truncate';
        } else if (st === 'up_to_date') {
            statusEl.innerText = `Up to date (v${info.current_version})`;
            statusEl.className = 'text-[10px] text-slate-400 font-mono text-right max-w-[200px] truncate';
        } else if (st === 'error') {
            statusEl.innerText = 'Update check failed';
            statusEl.title = info.error || '';
            statusEl.className = 'text-[10px] text-rose-400 font-mono text-right max-w-[200px] truncate';
        } else {
            statusEl.innerText = info.is_managed_install ? 'A/B auto-updates active' : 'Dev mode (manual git)';
            statusEl.className = 'text-[10px] text-slate-400 font-mono text-right max-w-[200px] truncate';
        }
    }

    if (isInitial && info.just_updated && info.changelog) {
        showChangelogModal(info.changelog);
    } else if (!isInitial && info.state === 'staged' && info.pending_version) {
        updateStatus(`✨ Update v${info.pending_version} is ready — will apply automatically on next launch.`);
    }
}

function refreshUpdateStatus(isInitial = false) {
    return fetch('/api/update_status')
        .then(r => r.json())
        .then(info => {
            applyUpdateStatusUI(info, isInitial);
            return info;
        })
        .catch(() => null);
}

function triggerManualUpdateCheck() {
    const statusEl = document.getElementById('settingsUpdateStatus');
    if (statusEl) {
        statusEl.innerText = 'Checking GitHub Releases...';
        statusEl.className = 'text-[10px] text-sky-400 font-mono text-right max-w-[200px] truncate';
    }
    if (updatePollTimer) {
        clearInterval(updatePollTimer);
        updatePollTimer = null;
    }

    fetch('/api/update_check', { method: 'POST' })
        .then(r => r.json())
        .then(info => {
            applyUpdateStatusUI(info, false);
            let ticks = 0;
            updatePollTimer = setInterval(async () => {
                ticks++;
                const latest = await refreshUpdateStatus(false);
                const busy = latest && ['checking', 'downloading', 'installing_deps'].includes(latest.state);
                if (!busy || ticks >= 50) {
                    clearInterval(updatePollTimer);
                    updatePollTimer = null;
                    if (latest && (latest.state === 'update_available' || latest.state === 'staged') && latest.changelog && latest.state === 'update_available') {
                        showChangelogModal(latest.changelog);
                    }
                }
            }, 1200);
        })
        .catch(() => {});
}
