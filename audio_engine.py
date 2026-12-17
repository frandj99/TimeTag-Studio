import os
import re
import io
import time
import uuid
import copy
import base64
import datetime
import subprocess
import settings

from mutagen.mp3 import MP3
from mutagen.flac import FLAC, Picture
from mutagen.wave import WAVE
from mutagen.mp4 import MP4, MP4Cover, MP4FreeForm
from mutagen.oggopus import OggOpus
from mutagen.oggvorbis import OggVorbis
from mutagen.id3 import (
    ID3, TIT2, TRCK, COMM, TPE1, TPE2, TPE4, TDRC, TYER, TDAT, TALB,
    APIC, TPOS, TCON, TCOM, TCOP, TPUB, TSRC, TBPM, TKEY, TIT3, USLT,
    TSSE, TENC, POPM, TXXX
)

from PIL import Image

# Library Genres Mapping from TagGenre
TAG_GENRES = {
    "Alternative - Indie": "AlternativeIndie",
    "Balli di Gruppo": "BalliGruppo",
    "Big Room": "BigRoom",
    "Bootleg": "Bootleg",
    "BootMash": "BootMash",
    "Bounce": "Bounce",
    "Chill": "Chill",
    "Dance": "Dance",
    "Discover Weekly": "DiscoverWeekly",
    "Dubstep": "Dubstep",
    "Electro": "Electro",
    "Electro House": "ElectroHouse",
    "Essential": "Essential",
    "Future House": "FutureHouse",
    "Future Rave": "FutureRave",
    "Hi-NRG": "HiNRG",
    "House": "House",
    "Ignoranza": "Ignoranza",
    "Italian": "Italian",
    "Italian Trap": "ItalianTrap",
    "Mainstream": "Mainstream",
    "Mashup": "Mashup",
    "Minimal": "Minimal",
    "Monstercat": "Monstercat",
    "NCS": "NCS",
    "OST": "OST",
    "Pop": "Pop",
    "Pre": "Pre",
    "Rap - HipHop": "Rap-HipHop",
    "Reggaeton": "Reggaeton",
    "Remix+": "Remix+",
    "Remix": "Remix",
    "Revival": "Revival",
    "Rock": "Rock",
    "Slap House": "SlapHouse",
    "Techno": "Techno",
    "Trash": "Trash",
    "Tropical": "Tropical"
}

# Standard Mp3tag mapping to ID3 frame classes
ID3_FIELD_MAP = {
    'TITLE': TIT2,
    'ARTIST': TPE1,
    'ALBUM': TALB,
    'ALBUMARTIST': TPE2,
    'ALBUM ARTIST': TPE2,
    'TRACK': TRCK,
    'TRACKNUMBER': TRCK,
    'DISCNUMBER': TPOS,
    'YEAR': TYER,
    'DATE': TDRC,
    'GENRE': TCON,
    'COMPOSER': TCOM,
    'COPYRIGHT': TCOP,
    'PUBLISHER': TPUB,
    'ORGANIZATION': TPUB,
    'ISRC': TSRC,
    'BPM': TBPM,
    'KEY': TKEY,
    'INITIALKEY': TKEY,
    'REMIXER': TPE4,
    'MIXARTIST': TPE4,
    'SUBTITLE': TIT3,
    'ENCODER': TSSE,
    'ENCODEDBY': TENC,
}

# Reverse mapping: ID3 frame id -> Mp3tag standard name
ID3_REVERSE_MAP = {
    'TIT2': 'TITLE',
    'TPE1': 'ARTIST',
    'TALB': 'ALBUM',
    'TPE2': 'ALBUMARTIST',
    'TRCK': 'TRACK',
    'TPOS': 'DISCNUMBER',
    'TYER': 'YEAR',
    'TDRC': 'DATE',
    'TDAT': 'DATE',
    'TCON': 'GENRE',
    'TCOM': 'COMPOSER',
    'TCOP': 'COPYRIGHT',
    'TPUB': 'PUBLISHER',
    'TSRC': 'ISRC',
    'TBPM': 'BPM',
    'TKEY': 'KEY',
    'TPE4': 'REMIXER',
    'TIT3': 'SUBTITLE',
    'TSSE': 'ENCODER',
    'TENC': 'ENCODEDBY',
}

# Standard Mp3tag mapping to MP4/M4A atoms
MP4_FIELD_MAP = {
    'TITLE': '\xa9nam',
    'ARTIST': '\xa9ART',
    'ALBUM': '\xa9alb',
    'ALBUMARTIST': 'aART',
    'ALBUM ARTIST': 'aART',
    'TRACK': 'trkn',
    'TRACKNUMBER': 'trkn',
    'DISCNUMBER': 'disk',
    'YEAR': '\xa9day',
    'DATE': '\xa9day',
    'GENRE': '\xa9gen',
    'COMMENT': '\xa9cmt',
    'COMPOSER': '\xa9wrt',
    'LYRICS': '\xa9lyr',
    'UNSYNCEDLYRICS': '\xa9lyr',
    'COPYRIGHT': 'cprt',
    'BPM': 'tmpo',
    'SUBTITLE': 'desc',
    'DESCRIPTION': 'desc',
    'ENCODER': '\xa9too',
    'GROUPING': '\xa9grp',
}

# Reverse mapping: MP4 atom -> Mp3tag standard name
MP4_REVERSE_MAP = {
    '\xa9nam': 'TITLE',
    '\xa9ART': 'ARTIST',
    'aART': 'ALBUMARTIST',
    '\xa9alb': 'ALBUM',
    '\xa9day': 'YEAR',
    '\xa9gen': 'GENRE',
    '\xa9cmt': 'COMMENT',
    '\xa9des': 'DESCRIPTION',
    'desc': 'DESCRIPTION',
    '\xa9wrt': 'COMPOSER',
    '\xa9lyr': 'LYRICS',
    'cprt': 'COPYRIGHT',
    'tmpo': 'BPM',
    '\xa9too': 'ENCODER',
    '\xa9grp': 'GROUPING',
    'soar': 'ARTISTSORT',
    'soal': 'ALBUMSORT',
    'sonm': 'TITLESORT',
    'soaa': 'ALBUMARTISTSORT',
    'soco': 'COMPOSERSORT',
}

PICTURE_TYPE_NAMES = {
    0: "Other",
    1: "32x32 pixels 'file icon'",
    2: "Other file icon",
    3: "Front Cover",
    4: "Back Cover",
    5: "Leaflet page",
    6: "Media (e.g. label side of CD)",
    7: "Lead artist/lead performer/soloist",
    8: "Artist/performer",
    9: "Conductor",
    10: "Band/Orchestra",
    11: "Composer",
    12: "Lyricist/text writer",
    13: "Recording Location",
    14: "During recording",
    15: "During performance",
    16: "Movie/video screen capture",
    17: "A bright coloured fish",
    18: "Illustration",
    19: "Band/artist logotype",
    20: "Publisher/Studio logotype"
}


# =========================================================================
# ARTWORK OPTIMIZER (MAX 1400x1400 JPEG < 700 KB)
# =========================================================================

def optimize_cover_image(image_input, max_dim=1400, max_kb=700):
    """
    Optimizes cover artwork to JPEG with max 1400x1400 dimensions and target size < 700KB.
    Returns (optimized_jpeg_bytes, width, height, mime_type).
    """
    if not image_input:
        return None, 0, 0, None

    try:
        if isinstance(image_input, (bytes, bytearray)):
            im = Image.open(io.BytesIO(image_input))
        elif isinstance(image_input, Image.Image):
            im = image_input
        else:
            return None, 0, 0, None

        # Convert to RGB (discard alpha channels cleanly with white background if PNG)
        if im.mode in ('RGBA', 'LA', 'P'):
            rgb_im = Image.new('RGB', im.size, (255, 255, 255))
            if im.mode == 'P':
                im = im.convert('RGBA')
            if 'A' in im.getbands():
                rgb_im.paste(im, mask=im.split()[-1])
            else:
                rgb_im.paste(im)
            im = rgb_im
        elif im.mode != 'RGB':
            im = im.convert('RGB')

        w, h = im.size
        if w > max_dim or h > max_dim:
            im.thumbnail((max_dim, max_dim), getattr(Image, 'Resampling', Image).LANCZOS)
            w, h = im.size

        # Optimize JPEG compression to ensure size < max_kb
        quality = 88
        buf = io.BytesIO()
        im.save(buf, format='JPEG', quality=quality, optimize=True, progressive=True)
        data = buf.getvalue()

        while len(data) > max_kb * 1024 and quality > 65:
            quality -= 6
            buf = io.BytesIO()
            im.save(buf, format='JPEG', quality=quality, optimize=True, progressive=True)
            data = buf.getvalue()

        return data, w, h, 'image/jpeg'

    except Exception as e:
        print("Error optimizing cover image:", e)
        if isinstance(image_input, (bytes, bytearray)):
            return image_input, 0, 0, 'image/jpeg'
        return None, 0, 0, None


def get_tag_list(tags, key):
    """Extracts all tag values from mutagen tags, handling lists and null-byte (\\x00) separators."""
    if not tags or key not in tags:
        return []
    frame = tags[key]
    if hasattr(frame, 'text') and isinstance(frame.text, list):
        res = []
        for item in frame.text:
            for sub in str(item).split('\x00'):
                if sub.strip():
                    res.append(sub.strip())
        return res
    val_str = str(frame)
    return [s.strip() for s in val_str.split('\x00') if s.strip()]


def get_tag_display(tags, key, sep=" / "):
    """Returns a joined string representation of multi-value tags for UI display."""
    vals = get_tag_list(tags, key)
    return sep.join(vals) if vals else ""


def get_comment_text(tags):
    """Extracts comment string from ID3 COMM frames, TXXX:comment, FLAC Vorbis COMMENT, or RIFF INFO."""
    if not tags:
        return ""
    if hasattr(tags, 'items'):
        for k, v in tags.items():
            if k.startswith('COMM'):
                if hasattr(v, 'text') and v.text:
                    t = str(v.text[0]).strip()
                    if t: return t
                t = str(v).strip()
                if t: return t

        for k, v in tags.items():
            if k.lower().startswith('txxx:') and 'comment' in k.lower():
                if hasattr(v, 'text') and v.text:
                    t = str(v.text[0]).strip()
                    if t: return t
                t = str(v).strip()
                if t: return t

    if isinstance(tags, dict) or hasattr(tags, 'get'):
        try:
            comms = tags.get('COMMENT', [])
            if comms:
                return str(comms[0]).strip()
        except Exception:
            pass
        try:
            cmt = tags.get('\xa9cmt', tags.get('\xa9des', []))
            if cmt:
                return str(cmt[0]).strip()
        except Exception:
            pass

    return ""





def parse_filename_tags(filename):
    """
    Intelligently parses track filenames into metadata tags (Artist, Title, Remixer, Year, Track Number, Publisher).
    Incorporates rules from 01-Fixtag.py:
    - Bracketed publisher extraction (e.g. [Spinnin Records])
    - Preserving protected duos (e.g. 'Dimitri Vegas & Like Mike')
    - Multi-artist separation (&, x, feat, vs, with)
    - Remixer & Anthem extraction (e.g. MANDY, VIP Edit, Festival Mix)
    - Clean Album tag generation without remix/extended suffix
    """
    base = re.sub(r'\.(mp3|flac|wav|aiff|m4a|ogg)$', '', filename, flags=re.I).strip()
    
    # 1. Clean site junk tags e.g. [Droploud], (Free DL), [320kbps]
    junk_patterns = [
        r'\[(Droploud|Hypeddit|Soundcloud|Free DL|FREE DOWNLOAD|320kbps|Buy = Free Download|mp3|flac|wav)\]',
        r'\((Droploud|Hypeddit|Soundcloud|Free DL|FREE DOWNLOAD|320kbps|Buy = Free Download|mp3|flac|wav)\)',
        r'\[FREE\s*(?:DOWNLOAD|DL)?\]',
        r'\(FREE\s*(?:DOWNLOAD|DL)?\)',
        r'\[HQ\]', r'\(HQ\)', r'\[OUT NOW\]', r'\(OUT NOW\)'
    ]
    for jp in junk_patterns:
        base = re.sub(jp, '', base, flags=re.I).strip()

    # 2. Extract leading track number (e.g. "01.", "01 -", "01_")
    track_num = None
    m_trck = re.match(r'^(\d{1,3})\s*[\.\-_\s]\s*(.+)$', base)
    if m_trck and not (len(m_trck.group(1)) == 4 and int(m_trck.group(1)) > 1900):
        track_num = m_trck.group(1)
        base = m_trck.group(2).strip()

    # 3. Extract trailing year (e.g. "_2024", "(2024)", " 2024")
    year = None
    m_yr = re.search(r'[\s_\(\[]((?:19|20)\d{2})[\s_\)\]]*$', base)
    if m_yr:
        year = m_yr.group(1)
        base = base[:m_yr.start()].strip(' _-')

    # 4. Extract publisher from brackets e.g. [Spinnin Records] (01-Fixtag rule)
    publisher = None
    m_pub = re.search(r'\[([^\]]+)\]', base)
    if m_pub:
        cand = m_pub.group(1).strip()
        if cand.lower() not in ['remix', 'bootleg', 'edit', 'vip', 'mix', 'flip', 'extended', 'original mix']:
            publisher = cand
            base = (base[:m_pub.start()] + ' ' + base[m_pub.end():]).strip(' _-')

    # 5. Standardize apostrophes & spaces
    base = base.replace('’', "'").replace('`', "'")

    # 6. Convert underscores to spaces
    if '_' in base:
        if '_-_' in base:
            base = base.replace('_-_', ' - ').replace('_', ' ')
        elif ' - ' not in base:
            base = base.replace('_', ' ')
        else:
            base = base.replace('_', ' ')
    base = re.sub(r'\s+', ' ', base).strip()

    artist_list = []
    title_raw = base
    artist_raw = ''

    # 7. Parse Artist vs Title vs Remix
    if ' - ' in base:
        parts = base.split(' - ', 1)
        artist_raw = parts[0].strip()
        title_raw = parts[1].strip()
    else:
        # Check for 'ft.' / 'feat.' pattern
        m_ft = re.search(r'\b(?:ft\.?|feat\.?|featuring)\b', base, flags=re.I)
        if m_ft:
            main_artist = base[:m_ft.start()].strip(' -_')
            after_ft = base[m_ft.end():].strip(' -_')
            words = [w for w in after_ft.split(' ') if w]
            
            # Check for remix / edit token at the end (e.g. MANDY, VIP, Flip, Bootleg, Remix)
            remix_part = ''
            if len(words) >= 4:
                last_w = words[-1]
                if last_w.lower() in ['remix', 'bootleg', 'edit', 'vip', 'flip', 'mix', 'anthem', 'rework']:
                    remix_part = f"({words[-2]} {last_w.title()})"
                    words = words[:-2]
                elif (last_w.isupper() and len(last_w) >= 2) or last_w.lower() in ['mandy', 'dimatik', 'krunk', 'subzero', 'rexx', 'hardwell']:
                    remix_part = f"({last_w} Remix)"
                    words = words[:-1]

            # Detect where Title starts
            starters = ["don't", 'dont', 'the', 'you', 'i', 'we', 'my', 'love', 'all', 'one', 'no', 'let', 'get', 'take', 'make', 'save', 'tell', 'never', 'feel', 'what', 'how', 'when', 'where', 'why', 'who', 'this', 'that', 'stay', 'run', 'fly', 'burn', 'dream', 'light', 'night', 'sun', 'sky', 'hold', 'lose', 'call', 'talk', 'turn', 'stop', 'go', 'come', 'find', 'hear', 'see', 'look', 'leave']
            title_start_idx = 1
            for i, w in enumerate(words):
                if i >= 1 and (w.lower() in starters or w.lower().startswith("don't") or w.lower().startswith("dont")):
                    title_start_idx = i
                    break
            else:
                if len(words) >= 4:
                    title_start_idx = 2

            feat_artist = ' '.join(words[:title_start_idx])
            title_words = ' '.join(words[title_start_idx:])
            
            artist_raw = f"{main_artist} feat. {feat_artist}"
            artist_list = [main_artist, feat_artist]
            title_raw = f"{title_words} {remix_part}".strip()
        else:
            artist_raw = ''
            title_raw = base

    # Extract featuring artists from title_raw (e.g. "Selecta (feat. elevatetoday)" or "Selecta feat. elevatetoday")
    extra_feat_artists = []
    if title_raw:
        for fm in re.finditer(r'[\(\[]\s*(?:feat\.?|ft\.?|featuring)\s+([^\)\]]+)[\)\]]', title_raw, flags=re.I):
            f_str = fm.group(1).strip()
            if f_str:
                extra_feat_artists.append(f_str)
        title_raw = re.sub(r'\s*[\(\[]\s*(?:feat\.?|ft\.?|featuring)\s+[^\)\]]+[\)\]]', '', title_raw, flags=re.I).strip()

        for fm in re.finditer(r'\s+(?:feat\.?|ft\.?|featuring)\s+([^\(\[\]]+?)(?=\s*[\(\[]|\s+-\s+|$)', title_raw, flags=re.I):
            f_str = fm.group(1).strip()
            if f_str:
                extra_feat_artists.append(f_str)
        title_raw = re.sub(r'\s+(?:feat\.?|ft\.?|featuring)\s+[^\(\[\]]+?(?=\s*[\(\[]|\s+-\s+|$)', '', title_raw, flags=re.I).strip()
        title_raw = re.sub(r'\s+', ' ', title_raw).strip()

    # If artist_raw exists or extra_feat_artists were found:
    combined_artist_sources = []
    if artist_list:
        combined_artist_sources.extend(artist_list)
    elif artist_raw:
        combined_artist_sources.append(artist_raw)
    combined_artist_sources.extend(extra_feat_artists)

    if combined_artist_sources:
        combined_raw = ' / '.join(combined_artist_sources)
        # Preserve protected duos from 01-Fixtag.py
        protected = {
            'Dimitri Vegas & Like Mike': '___DVLM___',
            'Dimitri Vegas\\Like Mike': '___DVLM___',
            'Dimitri Vegas and Like Mike': '___DVLM___'
        }
        for name, ph in protected.items():
            combined_raw = re.sub(re.escape(name), ph, combined_raw, flags=re.I)

        arts = re.split(r'\s+(?:feat\.?|ft\.?|featuring|&|x|vs\.?|with)\s+|\s*[/,;]\s*', combined_raw, flags=re.I)
        inv = {'___DVLM___': 'Dimitri Vegas & Like Mike'}
        deduped = []
        seen_art = set()
        for a in arts:
            val = inv.get(a.strip(), a.strip())
            if val and val.lower() not in seen_art:
                seen_art.add(val.lower())
                deduped.append(val)
        artist_list = deduped

    # Normalize Mashup terminology (Mash-Up / Mash-Edit -> Mashup)
    title_raw = normalize_mashup_title(title_raw)

    # Clean album tag according to 01-Fixtag.py (strip Remix/Extended Mix from title)
    clean_album = re.sub(
        r'\s*[\(\[][^\)\]]*(?:Remix|RMX|Mix|Extended|Edit|Bootleg|VIP|Flip|Anthem|Rework|Dub|Mashup|Tool|Re-?Vamp|Re-?Funk|Blend|feat\.?|ft\.?|featuring)[^\)\]]*[\)\]]\s*'
        r'|\s*-\s*Extended(?:\s+Mix)?\s*$'
        r'|\s*-\s*[^-()]+?(?:Remix|RMX|Mix|Edit|Bootleg|VIP|Flip|Rework|Mashup)\s*$',
        '',
        title_raw,
        flags=re.I
    ).strip()

    final_artists = artist_list if artist_list else ([artist_raw] if artist_raw else [])
    final_artists_disp = ' / '.join(artist_list) if artist_list else (artist_raw or '-')

    mashup_creators = extract_mashup_creators(title_raw)
    if mashup_creators:
        final_album_artists = mashup_creators
        final_album_artists_disp = ' / '.join(mashup_creators)
    else:
        final_album_artists = final_artists
        final_album_artists_disp = final_artists_disp

    return {
        'artist': final_artists,
        'artist_disp': final_artists_disp,
        'album_artist': final_album_artists,
        'album_artist_disp': final_album_artists_disp,
        'title': title_raw or '-',
        'album': clean_album or '-',
        'publisher': publisher or '',
        'year': year or '-',
        'track': track_num or '-'
    }


def load_track_metadata(filepath):
    """Reads audio file metadata and cover art image, returning JSON-serializable dictionary."""
    ext = os.path.splitext(filepath)[1].lower()
    fname = os.path.basename(filepath)
    
    meta = {
        'filepath': filepath,
        'filename': fname,
        'title': '-',
        'artist': [],
        'artist_disp': '-',
        'album_artist': [],
        'album_artist_disp': '-',
        'album': '-',
        'track': '-',
        'year': '-',
        'genre': [],
        'genre_disp': '-',
        'comment': '-',
        'publisher': '-',
        'duration': '-',
        'format': ext.upper().replace('.', ''),
        'bitrate': '-',
        'cover_b64': None,
        'cover_size_kb': 0,
        'cover_width': 0,
        'cover_height': 0
    }

    try:
        raw_cover_bytes = None

        if ext == '.mp3':
            audio = MP3(filepath)
            tags = audio.tags
            if tags:
                meta['title'] = get_tag_display(tags, 'TIT2') or '-'
                meta['artist'] = get_tag_list(tags, 'TPE1')
                meta['artist_disp'] = get_tag_display(tags, 'TPE1') or '-'
                meta['album_artist'] = get_tag_list(tags, 'TPE2')
                meta['album_artist_disp'] = get_tag_display(tags, 'TPE2') or '-'
                meta['album'] = get_tag_display(tags, 'TALB') or '-'
                meta['track'] = get_tag_display(tags, 'TRCK') or '-'
                meta['genre'] = get_tag_list(tags, 'TCON')
                meta['genre_disp'] = get_tag_display(tags, 'TCON') or '-'
                meta['comment'] = get_comment_text(tags) or '-'
                meta['publisher'] = get_tag_display(tags, 'TPUB') or '-'
                if 'TYER' in tags:
                    meta['year'] = str(tags['TYER'])
                elif 'TDRC' in tags:
                    meta['year'] = str(tags['TDRC']).split('-')[0]
                for k in tags.keys():
                    if k.startswith('APIC'):
                        raw_cover_bytes = tags[k].data
                        break
            mins, secs = divmod(int(audio.info.length), 60)
            meta['duration'] = f"{mins}:{secs:02d}"
            meta['bitrate'] = f"{int(audio.info.bitrate / 1000)} kbps"

        elif ext == '.flac':
            audio = FLAC(filepath)
            meta['title'] = " / ".join(audio.get('TITLE', ['-']))
            meta['artist'] = audio.get('ARTIST', [])
            meta['artist_disp'] = " / ".join(meta['artist']) if meta['artist'] else '-'
            albart = audio.get('ALBUMARTIST', audio.get('ALBUM ARTIST', []))
            meta['album_artist'] = albart
            meta['album_artist_disp'] = " / ".join(albart) if albart else '-'
            meta['album'] = " / ".join(audio.get('ALBUM', ['-']))
            meta['track'] = " / ".join(audio.get('TRACKNUMBER', ['-']))
            meta['year'] = " / ".join(audio.get('DATE', ['-']))
            meta['genre'] = audio.get('GENRE', [])
            meta['genre_disp'] = " / ".join(meta['genre']) if meta['genre'] else '-'
            meta['comment'] = get_comment_text(audio) or '-'
            meta['publisher'] = " / ".join(audio.get('PUBLISHER', audio.get('ORGANIZATION', ['-'])))
            if audio.pictures:
                raw_cover_bytes = audio.pictures[0].data
            mins, secs = divmod(int(audio.info.length), 60)
            meta['duration'] = f"{mins}:{secs:02d}"
            try:
                filesize = os.path.getsize(filepath)
                if audio.info.length > 0:
                    flac_kbps = int((filesize * 8 / audio.info.length) / 1000)
                    meta['bitrate'] = f"{flac_kbps} kbps"
                else:
                    meta['bitrate'] = "Lossless"
            except Exception:
                meta['bitrate'] = "Lossless"

        elif ext == '.wav':
            audio = WAVE(filepath)
            tags = audio.tags
            if tags:
                meta['title'] = get_tag_display(tags, 'TIT2') or '-'
                meta['artist'] = get_tag_list(tags, 'TPE1')
                meta['artist_disp'] = get_tag_display(tags, 'TPE1') or '-'
                meta['album_artist'] = get_tag_list(tags, 'TPE2')
                meta['album_artist_disp'] = get_tag_display(tags, 'TPE2') or '-'
                meta['album'] = get_tag_display(tags, 'TALB') or '-'
                meta['track'] = get_tag_display(tags, 'TRCK') or '-'
                meta['genre'] = get_tag_list(tags, 'TCON')
                meta['genre_disp'] = get_tag_display(tags, 'TCON') or '-'
                meta['comment'] = get_comment_text(tags) or '-'
                meta['publisher'] = get_tag_display(tags, 'TPUB') or '-'
                if 'TYER' in tags:
                    meta['year'] = str(tags['TYER'])
                elif 'TDRC' in tags:
                    meta['year'] = str(tags['TDRC']).split('-')[0]
                for k in tags.keys():
                    if k.startswith('APIC'):
                        raw_cover_bytes = tags[k].data
                        break
            mins, secs = divmod(int(audio.info.length), 60)
            meta['duration'] = f"{mins}:{secs:02d}"
            try:
                bps = getattr(audio.info, 'bits_per_sample', 16)
                sr = getattr(audio.info, 'sample_rate', 44100)
                ch = getattr(audio.info, 'channels', 2)
                kbps = int((bps * sr * ch) / 1000)
                meta['bitrate'] = f"{kbps} kbps"
            except Exception:
                meta['bitrate'] = "1411 kbps"

        elif ext in ('.m4a', '.alac', '.aac'):
            audio = MP4(filepath)
            tags = audio.tags
            if tags:
                meta['title'] = " / ".join(str(v) for v in tags.get('\xa9nam', [])) or '-'
                meta['artist'] = [str(v) for v in tags.get('\xa9ART', [])]
                meta['artist_disp'] = " / ".join(meta['artist']) if meta['artist'] else '-'
                albart = [str(v) for v in tags.get('aART', [])]
                meta['album_artist'] = albart
                meta['album_artist_disp'] = " / ".join(albart) if albart else '-'
                meta['album'] = " / ".join(str(v) for v in tags.get('\xa9alb', [])) or '-'

                trkn = tags.get('trkn', [])
                if trkn and isinstance(trkn[0], tuple):
                    trk_num, trk_tot = trkn[0]
                    if trk_tot > 0:
                        meta['track'] = f"{trk_num}/{trk_tot}"
                    elif trk_num > 0:
                        meta['track'] = str(trk_num)
                    else:
                        meta['track'] = '-'
                else:
                    meta['track'] = '-'

                meta['year'] = " / ".join(str(v) for v in tags.get('\xa9day', [])) or '-'
                meta['genre'] = [str(v) for v in tags.get('\xa9gen', [])]
                meta['genre_disp'] = " / ".join(meta['genre']) if meta['genre'] else '-'

                cmt = tags.get('\xa9cmt', tags.get('\xa9des', []))
                meta['comment'] = " / ".join(str(v) for v in cmt) if cmt else '-'

                pub_raw = tags.get('----:com.apple.iTunes:LABEL', [])
                if pub_raw:
                    meta['publisher'] = " / ".join(str(v) for v in pub_raw) or '-'

                covr = tags.get('covr', [])
                if covr:
                    raw_cover_bytes = bytes(covr[0])
            mins, secs = divmod(int(audio.info.length), 60)
            meta['duration'] = f"{mins}:{secs:02d}"
            
            is_alac = (getattr(audio.info, 'codec', '').lower() == 'alac') or ext == '.alac'
            if is_alac:
                meta['format'] = 'ALAC'
                meta['bitrate'] = 'Lossless'
            else:
                meta['format'] = 'M4A' if ext != '.aac' else 'AAC'
                try:
                    bitrate = getattr(audio.info, 'bitrate', 0)
                    if bitrate:
                        meta['bitrate'] = f"{int(bitrate / 1000)} kbps"
                    else:
                        filesize = os.path.getsize(filepath)
                        if audio.info.length > 0:
                            kbps = int((filesize * 8 / audio.info.length) / 1000)
                            meta['bitrate'] = f"{kbps} kbps"
                        else:
                            meta['bitrate'] = "AAC"
                except Exception:
                    meta['bitrate'] = "AAC"

        elif ext in ('.opus', '.ogg'):
            audio = OggOpus(filepath) if ext == '.opus' else OggVorbis(filepath)
            meta['title'] = " / ".join(audio.get('TITLE', ['-']))
            meta['artist'] = audio.get('ARTIST', [])
            meta['artist_disp'] = " / ".join(meta['artist']) if meta['artist'] else '-'
            albart = audio.get('ALBUMARTIST', audio.get('ALBUM ARTIST', []))
            meta['album_artist'] = albart
            meta['album_artist_disp'] = " / ".join(albart) if albart else '-'
            meta['album'] = " / ".join(audio.get('ALBUM', ['-']))
            meta['track'] = " / ".join(audio.get('TRACKNUMBER', ['-']))
            meta['year'] = " / ".join(audio.get('DATE', ['-']))
            meta['genre'] = audio.get('GENRE', [])
            meta['genre_disp'] = " / ".join(meta['genre']) if meta['genre'] else '-'
            meta['comment'] = get_comment_text(audio) or '-'
            meta['publisher'] = " / ".join(audio.get('PUBLISHER', audio.get('ORGANIZATION', ['-'])))
            meta['format'] = 'OPUS' if ext == '.opus' else 'OGG'

            mbp = audio.get('METADATA_BLOCK_PICTURE', [])
            if mbp:
                try:
                    p = Picture(base64.b64decode(mbp[0]))
                    raw_cover_bytes = p.data
                except Exception:
                    pass
            elif audio.get('COVERART', []):
                try:
                    raw_cover_bytes = base64.b64decode(audio['COVERART'][0])
                except Exception:
                    pass

            mins, secs = divmod(int(audio.info.length), 60)
            meta['duration'] = f"{mins}:{secs:02d}"
            try:
                bitrate = getattr(audio.info, 'bitrate', None)
                if bitrate:
                    meta['bitrate'] = f"{int(bitrate / 1000)} kbps"
                else:
                    filesize = os.path.getsize(filepath)
                    if audio.info.length > 0:
                        kbps = int((filesize * 8 / audio.info.length) / 1000)
                        meta['bitrate'] = f"{kbps} kbps"
                    else:
                        meta['bitrate'] = 'Opus' if ext == '.opus' else 'Ogg'
            except Exception:
                meta['bitrate'] = 'Opus' if ext == '.opus' else 'Ogg'

        if meta.get('publisher', '-') == '-':
            # Check if bracketed publisher in filename or title (e.g. [Monstercat], [Spinnin Records])
            m_pub = re.search(r'\[([^\]]+)\]', f"{meta.get('filename', '')} {meta.get('title', '')}")
            if m_pub:
                cand = m_pub.group(1).strip()
                if cand.lower() not in ['remix', 'bootleg', 'edit', 'vip', 'mix', 'flip', 'extended', 'original mix', '320kbps', 'droploud', 'hypeddit']:
                    meta['publisher'] = cand

        if raw_cover_bytes:
            try:
                # Use JPEG encoding for clean fast transfer & compact size
                jpeg_bytes, w, h, mime = optimize_cover_image(raw_cover_bytes)
                if jpeg_bytes:
                    meta['cover_size_kb'] = round(len(jpeg_bytes) / 1024, 1)
                    meta['cover_width'] = w or 0
                    meta['cover_height'] = h or 0
                    meta['cover_b64'] = "data:image/jpeg;base64," + base64.b64encode(jpeg_bytes).decode('utf-8')
            except Exception as e:
                print("Error encoding cover b64:", e)

    except Exception as e:
        print(f"Error reading {filepath}: {e}")

    return meta


def save_track_metadata(filepath, tags_dict, cover_bytes=None):
    """Writes updated tags and artwork cover to MP3, FLAC, or WAV file."""
    if not os.path.exists(filepath):
        return {'error': 'File not found'}

    ext = os.path.splitext(filepath)[1].lower()

    t_title = tags_dict.get('title', [])
    t_artist = tags_dict.get('artist', [])
    t_album_artist = tags_dict.get('album_artist', [])
    t_album = tags_dict.get('album', [])
    t_year = tags_dict.get('year', [])
    t_track = tags_dict.get('track', [])
    t_genre = tags_dict.get('genre', [])
    t_comment = str(tags_dict.get('comment', '')).strip()
    if t_comment == '-':
        t_comment = ''
    t_publisher = tags_dict.get('publisher')

    # Automagic Genre / Publisher to Comment mappings:
    # 1. Bootleg -> Remix+
    # 2. BootMash -> Mashup
    # 3. Monstercat publisher -> Monstercat
    genre_tokens = []
    if isinstance(t_genre, list):
        for g in t_genre:
            genre_tokens.extend(re.split(r'[/\\,;]+', str(g)))
    elif t_genre:
        genre_tokens = re.split(r'[/\\,;]+', str(t_genre))
    genre_tokens = [t.strip() for t in genre_tokens if t.strip()]

    title_str = ' '.join(t_title) if isinstance(t_title, list) else str(t_title)

    if any(t.lower() == 'bootleg' for t in genre_tokens) or re.search(r'\bBootleg\b', title_str, flags=re.IGNORECASE):
        t_comment = add_genre_to_comment_str(t_comment, 'Remix+')
    if any(t.lower() == 'bootmash' for t in genre_tokens) or re.search(r'\bBootMash\b', title_str, flags=re.IGNORECASE):
        t_comment = add_genre_to_comment_str(t_comment, 'Mashup')

    norm_genres = [re.sub(r'[\s\-_]+', '', t).lower() for t in genre_tokens]
    has_electro_house = any(n == 'electrohouse' for n in norm_genres) or any(re.search(r'\belectro\s*house\b', t, flags=re.IGNORECASE) for t in genre_tokens)
    has_electro_pure = any(t.strip().lower() == 'electro' for t in genre_tokens)

    if has_electro_house:
        t_comment = add_genre_to_comment_str(t_comment, 'ElectroHouse')
    elif has_electro_pure:
        t_comment = add_genre_to_comment_str(t_comment, 'Electro')

    if any(n == 'futurehouse' for n in norm_genres) or any(re.search(r'\bfuture\s*house\b', t, flags=re.IGNORECASE) for t in genre_tokens):
        t_comment = add_genre_to_comment_str(t_comment, 'FutureHouse')

    pub_str = ''
    if t_publisher:
        pub_str = t_publisher[0] if isinstance(t_publisher, list) else str(t_publisher)
    if not pub_str or pub_str == '-':
        try:
            existing_meta = load_track_metadata(filepath)
            pub_str = existing_meta.get('publisher', '')
        except Exception:
            pub_str = ''

    fn_test_str = f"{os.path.basename(filepath)} {title_str}"
    if 'monstercat' in str(pub_str).lower() or re.search(r'\[\s*Monstercat\s*\]', fn_test_str, flags=re.IGNORECASE):
        t_comment = add_genre_to_comment_str(t_comment, 'Monstercat')
        if not pub_str or pub_str == '-':
            pub_str = 'Monstercat'

    # Always ensure saved cover art is optimized JPEG (< 1400x1400 & < 700KB)
    if cover_bytes:
        cover_bytes, _, _, _ = optimize_cover_image(cover_bytes)

    try:
        if ext == '.mp3':
            audio = MP3(filepath)
            if audio.tags is None:
                audio.add_tags()
            audio.tags.version = (2, 3, 0)

            if t_title and any(t_title):
                audio.tags['TIT2'] = TIT2(encoding=3, text=[t for t in t_title if t])
            else:
                audio.tags.delall('TIT2')

            if t_artist and any(t_artist):
                audio.tags['TPE1'] = TPE1(encoding=3, text=[t for t in t_artist if t])
            else:
                audio.tags.delall('TPE1')

            if t_album_artist and any(t_album_artist):
                audio.tags['TPE2'] = TPE2(encoding=3, text=[t for t in t_album_artist if t])
            else:
                audio.tags.delall('TPE2')

            if t_album and any(t_album):
                audio.tags['TALB'] = TALB(encoding=3, text=[t for t in t_album if t])
            else:
                audio.tags.delall('TALB')

            if t_year and any(t_year):
                val_y = [t for t in t_year if t][0]
                audio.tags.delall('TDRC')
                audio.tags['TYER'] = TYER(encoding=3, text=val_y)
            else:
                audio.tags.delall('TYER')
                audio.tags.delall('TDRC')

            if t_track and any(t_track):
                audio.tags['TRCK'] = TRCK(encoding=3, text=[t for t in t_track if t][0])
            else:
                audio.tags.delall('TRCK')

            if t_genre and any(t_genre):
                audio.tags['TCON'] = TCON(encoding=3, text=[t for t in t_genre if t])
            else:
                audio.tags.delall('TCON')

            # Clean and write comment
            audio.tags.delall('COMM')
            for key in list(audio.tags.keys()):
                if key.lower().startswith('txxx:') and 'comment' in key.lower():
                    del audio.tags[key]
            if t_comment:
                audio.tags.add(COMM(encoding=3, lang='eng', desc='', text=[t_comment]))

            if cover_bytes:
                audio.tags.delall('APIC')
                audio.tags.add(APIC(encoding=3, mime='image/jpeg', type=3, desc='Cover', data=cover_bytes))
            
            # Remove unwanted clutter tags (encoder junk, unneeded tags, and fake text GEOB)
            # Retain genuine hidden binary tags (GEOB/PRIV) and valid DJ tags (BPM, INITIALKEY, etc.)
            audio.tags.delall('TSSE')
            audio.tags.delall('TENC')
            audio.tags.delall('USLT')
            unwanted_prefixes = [
                'MCDI', 'AENC', 'ETCO', 'MLLT', 'SYTC',
                'USLT', 'UNSYNCEDLYRICS', 'TSSE', 'TENC',
                'TXXX:ENCODER', 'TXXX:encoder', 'TXXX:ENCODERSETTINGS',
                'TXXX:major_brand', 'TXXX:minor_version', 'TXXX:compatible_brands'
            ]
            for key in list(audio.tags.keys()):
                k_up = key.upper()
                frame = audio.tags[key]
                is_fake_geob = False
                if k_up == 'TXXX:GEOB' or k_up.startswith('TXXX:GEOB'):
                    is_fake_geob = True
                elif hasattr(frame, 'text'):
                    for t in frame.text:
                        s = str(t)
                        if s.startswith('GEOB(') or "data=b'" in s:
                            is_fake_geob = True
                            break
                if (is_fake_geob or
                    k_up.startswith('MCDI') or
                    k_up.startswith('AENC') or
                    k_up.startswith('TSSE') or
                    k_up.startswith('TENC') or
                    k_up.startswith('USLT') or
                    k_up.startswith('UNSYNCEDLYRICS') or
                    any(pfx.upper() in k_up for pfx in unwanted_prefixes)):
                    del audio.tags[key]

            if pub_str and pub_str != '-':
                audio.tags['TPUB'] = TPUB(encoding=3, text=[pub_str])

            audio.save(v1=2, v2_version=3, v23_sep=None)

        elif ext == '.flac':
            audio = FLAC(filepath)
            
            if t_title and any(t_title):
                audio['TITLE'] = [t for t in t_title if t]
            elif 'TITLE' in audio:
                del audio['TITLE']

            if t_artist and any(t_artist):
                audio['ARTIST'] = [t for t in t_artist if t]
            elif 'ARTIST' in audio:
                del audio['ARTIST']

            if t_album_artist and any(t_album_artist):
                audio['ALBUMARTIST'] = [t for t in t_album_artist if t]
            elif 'ALBUMARTIST' in audio:
                del audio['ALBUMARTIST']
            if 'ALBUM ARTIST' in audio:
                del audio['ALBUM ARTIST']

            if t_album and any(t_album):
                audio['ALBUM'] = [t for t in t_album if t]
            elif 'ALBUM' in audio:
                del audio['ALBUM']

            if t_year and any(t_year):
                audio['DATE'] = [t for t in t_year if t]
            elif 'DATE' in audio:
                del audio['DATE']

            if t_track and any(t_track):
                tr_val = [t for t in t_track if t][0]
                audio['TRACKNUMBER'] = [tr_val]
                if '/' in str(tr_val):
                    parts = str(tr_val).split('/')
                    if len(parts) == 2 and parts[1].strip():
                        audio['TRACKTOTAL'] = [parts[1].strip()]
                        audio['TOTALTRACKS'] = [parts[1].strip()]
            elif 'TRACKNUMBER' in audio:
                del audio['TRACKNUMBER']
                if 'TRACKTOTAL' in audio: del audio['TRACKTOTAL']
                if 'TOTALTRACKS' in audio: del audio['TOTALTRACKS']

            if t_genre and any(t_genre):
                audio['GENRE'] = [t for t in t_genre if t]
            elif 'GENRE' in audio:
                del audio['GENRE']

            if t_comment:
                audio['COMMENT'] = [t_comment]
            elif 'COMMENT' in audio:
                del audio['COMMENT']

            if cover_bytes:
                pic = Picture()
                pic.data = cover_bytes
                pic.type = 3
                pic.mime = 'image/jpeg'
                audio.clear_pictures()
                audio.add_picture(pic)
            
            if pub_str and pub_str != '-':
                audio['PUBLISHER'] = [pub_str]

            # Remove unwanted clutter tags (encoder junk and fake text GEOB)
            # Retain valid DJ tags (BPM, INITIALKEY, KEY, SERATO_PLAYCOUNT, etc.)
            unwanted_flac = ['USLT', 'UNSYNCEDLYRICS', 'TSSE', 'ENCODER']
            for key in list(audio.keys()):
                k_up = key.upper()
                val_str = str(audio.get(key, ''))
                if (any(pfx in k_up for pfx in unwanted_flac) or
                    k_up == 'GEOB' or val_str.startswith('GEOB(') or "data=b'" in val_str):
                    del audio[key]

            audio.save()

        elif ext == '.wav':
            audio = WAVE(filepath)
            if audio.tags is None:
                audio.add_tags()
            audio.tags.version = (2, 3, 0)
            
            if t_title and any(t_title): audio.tags['TIT2'] = TIT2(encoding=3, text=[t for t in t_title if t])
            else: audio.tags.delall('TIT2')

            if t_artist and any(t_artist): audio.tags['TPE1'] = TPE1(encoding=3, text=[t for t in t_artist if t])
            else: audio.tags.delall('TPE1')

            if t_album_artist and any(t_album_artist): audio.tags['TPE2'] = TPE2(encoding=3, text=[t for t in t_album_artist if t])
            else: audio.tags.delall('TPE2')

            if t_album and any(t_album): audio.tags['TALB'] = TALB(encoding=3, text=[t for t in t_album if t])
            else: audio.tags.delall('TALB')

            audio.tags.delall('TDRC')
            audio.tags.delall('TDAT')
            audio.tags.delall('TIME')
            audio.tags.delall('TRDA')
            if t_year and any(t_year):
                val_y = [t for t in t_year if t][0]
                audio.tags['TYER'] = TYER(encoding=3, text=val_y)
            else:
                audio.tags.delall('TYER')

            if t_track and any(t_track):
                audio.tags['TRCK'] = TRCK(encoding=3, text=[t for t in t_track if t][0])
            else:
                audio.tags.delall('TRCK')

            if t_genre and any(t_genre):
                audio.tags['TCON'] = TCON(encoding=3, text=[t for t in t_genre if t])
            else:
                audio.tags.delall('TCON')

            audio.tags.delall('COMM')
            for key in list(audio.tags.keys()):
                if key.lower().startswith('txxx:') and 'comment' in key.lower():
                    del audio.tags[key]
            if t_comment: audio.tags.add(COMM(encoding=3, lang='eng', desc='', text=[t_comment]))

            if cover_bytes:
                audio.tags.delall('APIC')
                audio.tags.add(APIC(encoding=3, mime='image/jpeg', type=3, desc='Cover', data=cover_bytes))

            # Remove unwanted clutter tags (encoder junk, unneeded tags, and fake text GEOB)
            # Retain genuine hidden binary tags (GEOB/PRIV) and valid DJ tags (BPM, INITIALKEY, etc.)
            audio.tags.delall('TSSE')
            audio.tags.delall('TENC')
            audio.tags.delall('USLT')
            unwanted_prefixes = [
                'MCDI', 'AENC', 'ETCO', 'MLLT', 'SYTC',
                'USLT', 'UNSYNCEDLYRICS', 'TSSE', 'TENC',
                'TXXX:ENCODER', 'TXXX:encoder', 'TXXX:ENCODERSETTINGS',
                'TXXX:major_brand', 'TXXX:minor_version', 'TXXX:compatible_brands'
            ]
            for key in list(audio.tags.keys()):
                k_up = key.upper()
                frame = audio.tags[key]
                is_fake_geob = False
                if k_up == 'TXXX:GEOB' or k_up.startswith('TXXX:GEOB'):
                    is_fake_geob = True
                elif hasattr(frame, 'text'):
                    for t in frame.text:
                        s = str(t)
                        if s.startswith('GEOB(') or "data=b'" in s:
                            is_fake_geob = True
                            break
                if (is_fake_geob or
                    k_up.startswith('MCDI') or
                    k_up.startswith('AENC') or
                    k_up.startswith('TSSE') or
                    k_up.startswith('TENC') or
                    k_up.startswith('USLT') or
                    k_up.startswith('UNSYNCEDLYRICS') or
                    any(pfx.upper() in k_up for pfx in unwanted_prefixes)):
                    del audio.tags[key]

            if pub_str and pub_str != '-' and audio.tags is not None:
                audio.tags['TPUB'] = TPUB(encoding=3, text=[pub_str])

            audio.save(v2_version=3, v23_sep=None)

        elif ext in ('.m4a', '.aac'):
            audio = MP4(filepath)
            if audio.tags is None:
                audio.add_tags()

            if t_title and any(t_title):
                audio['\xa9nam'] = [t for t in t_title if t]
            elif '\xa9nam' in audio:
                del audio['\xa9nam']

            if t_artist and any(t_artist):
                audio['\xa9ART'] = [t for t in t_artist if t]
            elif '\xa9ART' in audio:
                del audio['\xa9ART']

            if t_album_artist and any(t_album_artist):
                audio['aART'] = [t for t in t_album_artist if t]
            elif 'aART' in audio:
                del audio['aART']

            if t_album and any(t_album):
                audio['\xa9alb'] = [t for t in t_album if t]
            elif '\xa9alb' in audio:
                del audio['\xa9alb']

            if t_year and any(t_year):
                audio['\xa9day'] = [t for t in t_year if t]
            elif '\xa9day' in audio:
                del audio['\xa9day']

            if t_track and any(t_track):
                try:
                    trk_str = str(t_track[0]).strip()
                    if '/' in trk_str:
                        p1, p2 = trk_str.split('/', 1)
                        audio['trkn'] = [(int(p1), int(p2))]
                    else:
                        audio['trkn'] = [(int(trk_str), 0)]
                except Exception:
                    pass
            elif 'trkn' in audio:
                del audio['trkn']

            if t_genre and any(t_genre):
                audio['\xa9gen'] = [t for t in t_genre if t]
            elif '\xa9gen' in audio:
                del audio['\xa9gen']

            if t_comment:
                audio['\xa9cmt'] = [t_comment]
            elif '\xa9cmt' in audio:
                del audio['\xa9cmt']

            if cover_bytes:
                audio['covr'] = [MP4Cover(cover_bytes, imageformat=MP4Cover.FORMAT_JPEG)]

            # Remove unwanted clutter tags
            unwanted_prefixes = ['USLT', 'UNSYNCEDLYRICS', 'TSSE', 'encoder', 'ENCODER']
            for key in list(audio.keys()):
                if any(pfx.lower() in key.lower() for pfx in unwanted_prefixes):
                    del audio[key]

            if pub_str and pub_str != '-':
                audio['----:com.apple.iTunes:LABEL'] = [MP4FreeForm(pub_str.encode('utf-8'))]

            audio.save()

        elif ext in ('.opus', '.ogg'):
            audio = OggOpus(filepath) if ext == '.opus' else OggVorbis(filepath)

            if t_title and any(t_title): audio['TITLE'] = [t for t in t_title if t]
            elif 'TITLE' in audio: del audio['TITLE']

            if t_artist and any(t_artist): audio['ARTIST'] = [t for t in t_artist if t]
            elif 'ARTIST' in audio: del audio['ARTIST']

            if t_album_artist and any(t_album_artist): audio['ALBUMARTIST'] = [t for t in t_album_artist if t]
            elif 'ALBUMARTIST' in audio: del audio['ALBUMARTIST']
            if 'ALBUM ARTIST' in audio: del audio['ALBUM ARTIST']

            if t_album and any(t_album): audio['ALBUM'] = [t for t in t_album if t]
            elif 'ALBUM' in audio: del audio['ALBUM']

            if t_year and any(t_year): audio['DATE'] = [t for t in t_year if t]
            elif 'DATE' in audio: del audio['DATE']

            if t_track and any(t_track): audio['TRACKNUMBER'] = [t for t in t_track if t]
            elif 'TRACKNUMBER' in audio: del audio['TRACKNUMBER']

            if t_genre and any(t_genre): audio['GENRE'] = [t for t in t_genre if t]
            elif 'GENRE' in audio: del audio['GENRE']

            if t_comment: audio['COMMENT'] = [t_comment]
            elif 'COMMENT' in audio: del audio['COMMENT']

            if cover_bytes:
                pic = Picture()
                pic.data = cover_bytes
                pic.type = 3
                pic.mime = 'image/jpeg'
                audio['METADATA_BLOCK_PICTURE'] = [base64.b64encode(pic.write()).decode('ascii')]

            if pub_str and pub_str != '-':
                audio['PUBLISHER'] = [pub_str]

            # Remove unwanted clutter tags (encoder junk and fake text GEOB)
            # Retain valid DJ tags (BPM, INITIALKEY, KEY, SERATO_PLAYCOUNT, etc.)
            unwanted_flac = ['USLT', 'UNSYNCEDLYRICS', 'TSSE', 'ENCODER']
            for key in list(audio.keys()):
                k_up = key.upper()
                val_str = str(audio.get(key, ''))
                if (any(pfx in k_up for pfx in unwanted_flac) or
                    k_up == 'GEOB' or val_str.startswith('GEOB(') or "data=b'" in val_str):
                    del audio[key]

            audio.save()

    except Exception as e:
        print(f"Error saving metadata to {filepath}: {e}")
        return {'error': str(e)}

    return load_track_metadata(filepath)


def normalize_mashup_title(text):
    """
    Standardizes Mashup terminology:
      - 'Mash-Up', 'Mash Up', 'Mash-up' -> 'Mashup'
      - 'Mash-Edit', 'Mash Edit', 'mash-edit', 'Mashup-Edit' -> 'Mashup'
      - 'Mash-Boot', 'Mash Boot', 'mash-boot', 'Mashup-Boot' -> 'Mashup'
    """
    if not text or not isinstance(text, str):
        return text
    return re.sub(r'\bMash(?:up)?[- ]?(?:Up|Edit|Boot)\b', 'Mashup', text, flags=re.IGNORECASE)


def extract_mashup_creators(title, exceptions=None):
    """
    Extracts the mashup, bootleg, edit, flip, blend, re-funk, or revamp creators from parenthesized credits in the title.
    Example:
      'We Like To Pattack (YuB & Alavie Mash-Up)' -> ['YuB', 'Alavie']
      'Rock With Timeless Chanel (YuB & Pekka Mash-Boot)' -> ['YuB', 'Pekka']
      'Relight My Fire (YuB & WHYTHO & IRVY Re-Funk)' -> ['YuB', 'WHYTHO', 'IRVY']
      'Satisfaction Down Low (YuB & 917Josh Blend Mix)' -> ['YuB', '917Josh']
      'No São Paulo Good (YuB Rave Revival Mash-Up)' -> ['YuB']
      'POPOPOPO (YuB & EDMMARO Re-Vamp)' -> ['YuB', 'EDMMARO']
      'Who Said (YuB & NIVEK Bootleg)' -> ['YuB', 'NIVEK']
      'Skrillex - Ruffneck (Full Flex) (YuB & Lupage Flip)' -> ['YuB', 'Lupage']
    """
    if not title or not isinstance(title, str):
        return None

    # Search for parenthetical or bracketed sections from right to left
    groups = list(re.finditer(r'[\(\[]([^\)\]]+)[\)\]]', title))
    if not groups:
        return None

    if exceptions is None:
        try:
            cfg = settings.load_settings()
            exceptions = cfg.get('title_case_exceptions', ['EDMMARO', 'YuB', 'GIORGIONE'])
        except Exception:
            exceptions = ['EDMMARO', 'YuB', 'GIORGIONE']

    for match in reversed(groups):
        raw_content = match.group(1).strip()
        content = normalize_mashup_title(raw_content).strip()

        # Check if this parenthetical contains a mashup / bootleg / edit indicator
        desc_match = re.search(r'\b(?:Mashup|Bootleg|Flip|Re-?Vamp|Revamp|Re-?Funk|Refunk|Re-?Work|Rework|Re-?Edit|Reedit|Re-?Fix|Refix|Blend(?:\s*Mix)?|Edit|Tool|Remix|RMX|Mash-?Boot|Mash-?Edit|Mash-?Up)\b', content, flags=re.IGNORECASE)
        if not desc_match:
            continue

        # Strip the trailing descriptor
        creator_part = re.sub(r'\s*(?:Mashup|Bootleg|Flip|Re-?Vamp|Revamp|Re-?Funk|Refunk|Re-?Work|Rework|Re-?Edit|Reedit|Re-?Fix|Refix|Blend(?:\s*Mix)?|Edit|Tool|Remix|RMX|Mash-?Boot|Mash-?Edit|Mash-?Up)\s*$', '', content, flags=re.IGNORECASE).strip()

        # Strip trailing style modifiers (e.g. "Rave Revival", "Jumpstyle", "Hardstyle", "VIP", "2024", etc.)
        style_pattern = r'\s+(?:Rave\s+Revival|Jumpstyle|Hardstyle|Hard\s+Techno|Techno|Psy|Trance|House|Bounce|Speed\s+Up|Sped\s+Up|Slowed|VIP|Short|Intro|Outro|Club|Festival|Extended|Radio|Mainstage|Peak\s+Time|Hard\s+Dance|Future\s+Rave|\d{4})\s*$'
        creator_part = re.sub(style_pattern, '', creator_part, flags=re.IGNORECASE).strip()

        if not creator_part or creator_part.lower() in [
            'extended', 'original', 'radio', 'club', 'dub', 'instrumental',
            'clean', 'dirty', 'acoustic', 'live', 'short', 'full', 'vip'
        ]:
            continue

        protected = {
            'Dimitri Vegas & Like Mike': '___DVLM___',
            'Dimitri Vegas\\Like Mike': '___DVLM___',
            'Dimitri Vegas and Like Mike': '___DVLM___'
        }
        for name, ph in protected.items():
            creator_part = re.sub(re.escape(name), ph, creator_part, flags=re.IGNORECASE)

        parts = re.split(r'\s+(?:feat\.?|ft\.?|featuring|&|x|vs\.?|with)\s+|\s*[/,;]\s*', creator_part, flags=re.IGNORECASE)
        inv = {'___DVLM___': 'Dimitri Vegas & Like Mike'}

        creators = []
        for p in parts:
            c = inv.get(p.strip(), p.strip())
            if c:
                if exceptions:
                    for exc in exceptions:
                        if c.lower() == exc.lower():
                            c = exc
                            break
                creators.append(c)

        if creators:
            return creators

    return None


def fix_title_capitalization(title, custom_exceptions=None):
    """
    Capitalizes every word in the title string while strictly preserving specified exceptions
    (e.g., EDMMARO, YuB, GIORGIONE, acronyms, Roman numerals) and properly handling contractions
    (e.g. don't, it's), hyphens (Spider-Man), slashes, and bracketed sub-titles.
    """
    if not title or not isinstance(title, str):
        return title

    title = normalize_mashup_title(title)

    default_exceptions = [
        'EDMMARO', 'YuB', 'GIORGIONE',
        'VIP', 'RMX', 'B2B', 'DJ', 'MC', 'ID', 'EP', 'LP', 'OST',
        'II', 'III', 'IV', 'VI', 'VII', 'VIII', 'IX', 'XI', 'XII'
    ]
    exceptions = list(default_exceptions)
    if custom_exceptions:
        for exc in custom_exceptions:
            if exc and exc not in exceptions:
                exceptions.append(exc)

    exc_map = {e.lower(): e for e in exceptions}

    def cap_word(word):
        if not word:
            return word
        w_lower = word.lower()
        if w_lower in exc_map:
            return exc_map[w_lower]

        # Handle contractions and names with apostrophes (', ’)
        m = re.match(r'^([A-Za-z\u00C0-\u024F]+)([\'’])([A-Za-z\u00C0-\u024F]+)$', word)
        if m:
            prefix, apos, suffix = m.groups()
            p_low = prefix.lower()
            s_low = suffix.lower()

            if w_lower in exc_map:
                return exc_map[w_lower]

            # Common contractions: don't, it's, i'm, we've, you're, they'll, he'd
            if s_low in ('t', 's', 'm', 'd', 'll', 're', 've'):
                return prefix[:1].upper() + prefix[1:].lower() + apos + s_low
            # Names like O'Connor, D'Agostino, L'Amour, McDonald
            if p_low in ('o', 'd', 'l', 'm', 'mc'):
                return prefix[:1].upper() + prefix[1:].lower() + apos + suffix[:1].upper() + suffix[1:].lower()

            return prefix[:1].upper() + prefix[1:].lower() + apos + suffix[:1].upper() + suffix[1:].lower()

        # Handle 'N' in rock 'n' roll
        if w_lower == 'n':
            return 'N'

        # Standard word: First char capitalized, rest lower
        return word[:1].upper() + word[1:].lower()

    def token_repl(match):
        token = match.group(0)
        # If token has hyphens (e.g. Spider-Man, Pre-Order)
        if '-' in token and len(token) > 1:
            return '-'.join(cap_word(p) for p in token.split('-'))
        # If token has slashes (e.g. AC/DC)
        if '/' in token and len(token) > 1:
            return '/'.join(cap_word(p) for p in token.split('/'))
        return cap_word(token)

    # Match word sequences including internal apostrophes
    res = re.sub(r'[A-Za-z0-9\u00C0-\u024F]+(?:[\'’][A-Za-z0-9\u00C0-\u024F]+)*', token_repl, title)

    # Apply exception list for any remaining or multi-word matches (sorted longest first)
    for exc in sorted(exceptions, key=len, reverse=True):
        pattern = r'(?i)\b' + re.escape(exc) + r'\b'
        res = re.sub(pattern, exc, res)

    return res


def fix_field_capitalization_track(filepath, field='title', custom_exceptions=None):
    """
    Capitalizes the specified tag field ('title', 'album', 'artist', 'album_artist')
    of an audio track on disk and returns updated metadata.
    """
    if not os.path.exists(filepath):
        return {'error': 'File not found'}

    ext = os.path.splitext(filepath)[1].lower()
    meta = load_track_metadata(filepath)

    if custom_exceptions is None:
        try:
            cfg = settings.load_settings()
            custom_exceptions = cfg.get('title_case_exceptions', [])
        except Exception:
            custom_exceptions = []

    field = (field or 'title').lower()

    if field == 'title':
        val = meta.get('title', '')
        if not val or val == '-':
            return meta
        new_val = fix_title_capitalization(val, custom_exceptions)
        if new_val == val:
            return meta
        try:
            if ext == '.mp3':
                audio = MP3(filepath, ID3=ID3)
                if audio.tags is None: audio.add_tags()
                audio.tags['TIT2'] = TIT2(encoding=3, text=[new_val])
                audio.save(v1=2, v2_version=3, v23_sep=None)
            elif ext == '.flac':
                audio = FLAC(filepath)
                audio['TITLE'] = [new_val]
                audio.save()
            elif ext == '.wav':
                audio = WAVE(filepath)
                if audio.tags is None: audio.add_tags()
                audio.tags['TIT2'] = TIT2(encoding=3, text=[new_val])
                audio.save(v2_version=3, v23_sep=None)
            elif ext in ('.m4a', '.alac', '.aac'):
                audio = MP4(filepath)
                if audio.tags is None: audio.add_tags()
                audio['\xa9nam'] = [new_val]
                audio.save()
            elif ext in ('.opus', '.ogg'):
                audio = OggOpus(filepath) if ext == '.opus' else OggVorbis(filepath)
                audio['TITLE'] = [new_val]
                audio.save()
        except Exception as e:
            return {'error': str(e)}

    elif field == 'album':
        val = meta.get('album', '')
        if not val or val == '-':
            return meta
        new_val = fix_title_capitalization(val, custom_exceptions)
        if new_val == val:
            return meta
        try:
            if ext == '.mp3':
                audio = MP3(filepath, ID3=ID3)
                if audio.tags is None: audio.add_tags()
                audio.tags['TALB'] = TALB(encoding=3, text=[new_val])
                audio.save(v1=2, v2_version=3, v23_sep=None)
            elif ext == '.flac':
                audio = FLAC(filepath)
                audio['ALBUM'] = [new_val]
                audio.save()
            elif ext == '.wav':
                audio = WAVE(filepath)
                if audio.tags is None: audio.add_tags()
                audio.tags['TALB'] = TALB(encoding=3, text=[new_val])
                audio.save(v2_version=3, v23_sep=None)
            elif ext in ('.m4a', '.alac', '.aac'):
                audio = MP4(filepath)
                if audio.tags is None: audio.add_tags()
                audio['\xa9alb'] = [new_val]
                audio.save()
            elif ext in ('.opus', '.ogg'):
                audio = OggOpus(filepath) if ext == '.opus' else OggVorbis(filepath)
                audio['ALBUM'] = [new_val]
                audio.save()
        except Exception as e:
            return {'error': str(e)}

    elif field == 'artist':
        vals = meta.get('artist', [])
        if not vals:
            disp = meta.get('artist_disp', '')
            vals = [disp] if disp and disp != '-' else []
        if not vals:
            return meta
        new_vals = [fix_title_capitalization(v, custom_exceptions) for v in vals if v]
        if new_vals == vals:
            return meta
        try:
            if ext == '.mp3':
                audio = MP3(filepath, ID3=ID3)
                if audio.tags is None: audio.add_tags()
                audio.tags['TPE1'] = TPE1(encoding=3, text=new_vals)
                audio.save(v1=2, v2_version=3, v23_sep=None)
            elif ext == '.flac':
                audio = FLAC(filepath)
                audio['ARTIST'] = new_vals
                audio.save()
            elif ext == '.wav':
                audio = WAVE(filepath)
                if audio.tags is None: audio.add_tags()
                audio.tags['TPE1'] = TPE1(encoding=3, text=new_vals)
                audio.save(v2_version=3, v23_sep=None)
            elif ext in ('.m4a', '.alac', '.aac'):
                audio = MP4(filepath)
                if audio.tags is None: audio.add_tags()
                audio['\xa9ART'] = new_vals
                audio.save()
            elif ext in ('.opus', '.ogg'):
                audio = OggOpus(filepath) if ext == '.opus' else OggVorbis(filepath)
                audio['ARTIST'] = new_vals
                audio.save()
        except Exception as e:
            return {'error': str(e)}

    elif field == 'album_artist':
        vals = meta.get('album_artist', [])
        if not vals:
            disp = meta.get('album_artist_disp', '')
            vals = [disp] if disp and disp != '-' else []
        if not vals:
            return meta
        new_vals = [fix_title_capitalization(v, custom_exceptions) for v in vals if v]
        if new_vals == vals:
            return meta
        try:
            if ext == '.mp3':
                audio = MP3(filepath, ID3=ID3)
                if audio.tags is None: audio.add_tags()
                audio.tags['TPE2'] = TPE2(encoding=3, text=new_vals)
                audio.save(v1=2, v2_version=3, v23_sep=None)
            elif ext == '.flac':
                audio = FLAC(filepath)
                audio['ALBUMARTIST'] = new_vals
                audio.save()
            elif ext == '.wav':
                audio = WAVE(filepath)
                if audio.tags is None: audio.add_tags()
                audio.tags['TPE2'] = TPE2(encoding=3, text=new_vals)
                audio.save(v2_version=3, v23_sep=None)
            elif ext in ('.m4a', '.alac', '.aac'):
                audio = MP4(filepath)
                if audio.tags is None: audio.add_tags()
                audio['aART'] = new_vals
                audio.save()
            elif ext in ('.opus', '.ogg'):
                audio = OggOpus(filepath) if ext == '.opus' else OggVorbis(filepath)
                audio['ALBUMARTIST'] = new_vals
                audio.save()
        except Exception as e:
            return {'error': str(e)}

    return load_track_metadata(filepath)


def fix_title_capitalization_track(filepath, custom_exceptions=None):
    return fix_field_capitalization_track(filepath, field='title', custom_exceptions=custom_exceptions)


def get_valid_my_genres_catalog():
    """
    Returns a list of (pattern_str, canonical_code) pairs for all base TAG_GENRES
    and custom_genres from settings.json, sorted longest pattern first so multi-word
    or compound genres (e.g. 'FutureHouse' / 'Future House') match before shorter ones ('House').
    """
    entries = []
    seen_patterns = set()

    def add_entry(pat, code):
        p_clean = (pat or '').strip()
        c_clean = (code or '').strip()
        if p_clean and c_clean and p_clean.lower() not in seen_patterns:
            seen_patterns.add(p_clean.lower())
            entries.append((p_clean, c_clean))

    for name, code in TAG_GENRES.items():
        add_entry(code, code)
        add_entry(name, code)
        add_entry(name.replace(' ', ''), code)

    try:
        cfg = settings.load_settings()
        for cg in cfg.get('custom_genres', []):
            code = (cg.get('code') or '').strip()
            name = (cg.get('name') or '').strip()
            if code:
                add_entry(code, code)
            if name and code:
                add_entry(name, code)
                add_entry(name.replace(' ', ''), code)
    except Exception:
        pass

    entries.sort(key=lambda x: len(x[0]), reverse=True)
    return entries


def clean_comment_for_smart_fix(comment_str):
    """
    Cleans the comment field during Smart Fix:
      - Removes 'Delivered By Inflyte' (and variations)
      - Removes any URLs / web links / domains
      - Retains ONLY the user's 'My Genres' (from TAG_GENRES + custom_genres) and 'Extended'
    """
    if not comment_str or comment_str == '-':
        return ''

    text = str(comment_str).strip()
    if not text:
        return ''

    # 1. Strip 'Delivered By Inflyte' and any web links / URLs / domains
    text = re.sub(r'\bDelivered\s+By\s+Inflyte\b', ' ', text, flags=re.IGNORECASE)
    text = re.sub(r'https?://\S+', ' ', text, flags=re.IGNORECASE)
    text = re.sub(r'www\.\S+', ' ', text, flags=re.IGNORECASE)
    text = re.sub(
        r'\b[a-z0-9.-]+\.(?:com|net|org|io|co|uk|de|it|fr|nl|me|fm|to|ly|app|info|biz|tv|cc|gg|xyz|link)\b(?:/\S*)?',
        ' ',
        text,
        flags=re.IGNORECASE
    )

    has_extended = bool(re.search(r'\bExtended\b', text, flags=re.IGNORECASE))
    has_instrumental = bool(re.search(r'\bInstrumental\b', text, flags=re.IGNORECASE))
    working = re.sub(r'\b(Extended|Instrumental)\b', ' ', text, flags=re.IGNORECASE)

    # 2. Extract only valid 'My Genre' codes in order of appearance
    catalog = get_valid_my_genres_catalog()
    matches = []  # list of (start_pos, canonical_code)

    for pat, canon_code in catalog:
        lookahead = r'(?![A-Za-z0-9])' if pat.endswith('+') else r'(?![A-Za-z0-9+])'
        regex = re.compile(r'(?<![A-Za-z0-9])' + re.escape(pat) + lookahead, flags=re.IGNORECASE)
        for m in regex.finditer(working):
            matches.append((m.start(), canon_code))
        working = regex.sub(lambda m: ' ' * (m.end() - m.start()), working)

    matches.sort(key=lambda x: x[0])

    ordered_genres = []
    seen_codes = set()
    for _, code in matches:
        if code.lower() not in seen_codes:
            seen_codes.add(code.lower())
            ordered_genres.append(code)

    if has_extended:
        ordered_genres.append('Extended')
    if has_instrumental:
        ordered_genres.append('Instrumental')

    return ' '.join(ordered_genres)


def add_genre_to_comment_str(comment_str, genre_to_add):
    """
    Safely adds a 'My Genre' code (e.g. 'Remix+', 'Mashup', 'Monstercat') into a comment string:
      - Avoids duplicating the code (case-insensitive, boundary-aware)
      - Keeps 'Extended' and 'Instrumental' suffixes at the end if present
    """
    if not genre_to_add:
        return str(comment_str or '').strip()
    genre_code = str(genre_to_add).strip()
    if not genre_code:
        return str(comment_str or '').strip()

    cur = str(comment_str).strip() if (comment_str and comment_str != '-') else ''
    if not cur:
        return genre_code

    # Check if already present as whole word / token
    lookahead = r'(?![A-Za-z0-9])' if genre_code.endswith('+') else r'(?![A-Za-z0-9+])'
    pat = re.compile(r'(?<![A-Za-z0-9])' + re.escape(genre_code) + lookahead, flags=re.IGNORECASE)
    if pat.search(cur):
        return cur

    has_extended = bool(re.search(r'\bExtended\b', cur, flags=re.IGNORECASE))
    has_instrumental = bool(re.search(r'\bInstrumental\b', cur, flags=re.IGNORECASE))
    base = re.sub(r'\b(Extended|Instrumental)\b', ' ', cur, flags=re.IGNORECASE).strip()
    base = re.sub(r'\s+', ' ', base).strip()

    if base:
        new_val = f"{base} {genre_code}"
    else:
        new_val = genre_code

    if has_extended:
        new_val = f"{new_val} Extended"
    if has_instrumental:
        new_val = f"{new_val} Instrumental"

    return new_val.strip()

    return new_val.strip()


def get_clean_title_stem(s):
    """Normalizes title or filename by stripping brackets, leading artist, extended/remix suffixes, and punctuation."""
    if not s or s == '-':
        return ''
    s = str(s).strip()
    s = os.path.splitext(s)[0]
    s = re.sub(r'\[[^\]]+\]', '', s)
    if ' - ' in s:
        s = s.split(' - ', 1)[1]
    s = re.sub(r'\s*[\(\[][^\)\]]*(?:Extended|Club|Radio|Original|Mix|Edit|Remix|Bootleg|VIP|Flip|Instrumental)[^\)\]]*[\)\]]', '', s, flags=re.IGNORECASE)
    s = re.sub(r'[\s\-_\.]+', ' ', s).strip().lower()
    return s


def deduce_smart_track_number(filepath, title='', artists=None, album='', comment='', genre=None, existing_track_num=''):
    """
    Intelligently deduces and completes track numbering (e.g. 1/1, 1/2, 2/2, 2/3, 3/3, X/Total):
      - If an Instrumental version is present in the release / folder:
          - Instrumental -> 3/3 (or 3/Total)
          - Extended -> 2/3 (or 2/Total)
          - Radio / Original -> 1/3 (or 1/Total)
      - If no Instrumental:
          - Extended mix -> easily 2/2 (or 2/Total)
          - Radio / Original -> 1/2
      - Bootleg or Mashup -> easily 1/1
      - Inspects other files of the same artist/album in the folder to inherit known total
      - If any track number is present (e.g. '1' or '2'), preserves the track index and completes the total
      - If already complete (e.g. 1/2, 2/2, 01/02), preserves as is
    """
    raw = str(existing_track_num or '').strip()
    if raw == '-':
        raw = ''

    # 1. If already complete in X/Y format with valid total > 0, preserve it
    m_full = re.match(r'^(\d+)\s*/\s*(\d+)$', raw)
    if m_full and int(m_full.group(2)) > 0:
        return f"{int(m_full.group(1))}/{int(m_full.group(2))}"

    single_num = None
    if m_full:
        single_num = int(m_full.group(1))
    elif re.match(r'^\d+$', raw):
        single_num = int(raw)

    filename = os.path.basename(filepath)
    test_str = f"{filename} {title} {comment}"
    is_ext = bool(
        re.search(r'\b(Extended(?:\s+Mix)?|Club\s+Mix)\b', test_str, re.IGNORECASE) or
        re.search(r'[\(\[]\s*Extended', test_str, re.IGNORECASE)
    )
    is_instr = bool(
        re.search(r'\bInstrumental\b', test_str, re.IGNORECASE) or
        re.search(r'[\(\[]\s*Instrumental', test_str, re.IGNORECASE)
    )

    g_str = ' '.join(str(g) for g in (genre or []))
    test_mash = f"{filename} {title} {comment} {g_str}"
    is_mashup = bool(
        extract_mashup_creators(title) or
        extract_mashup_creators(filename) or
        re.search(r'\b(Mashup|Bootleg|BootMash|Flip|Blend|Tool|Re-?Vamp|Re-?Funk)\b', test_mash, re.IGNORECASE)
    )

    # 2. Mashup / Bootleg rule: standalone DJ tool / bootleg -> 1/1
    if is_mashup:
        num = single_num if single_num else 1
        return f"{num}/1"

    # 3. Analyze folder for companion files or other tracks in release
    folder = os.path.dirname(filepath)
    has_companion_radio = False
    has_companion_extended = False
    has_companion_instrumental = False
    known_total = None
    rel_count = 1
    clean_stem = get_clean_title_stem(title or filename)

    if folder and os.path.isdir(folder):
        audio_exts = {'.mp3', '.flac', '.wav', '.aif', '.aiff', '.m4a'}
        curr_base = os.path.splitext(filename)[0].lower()
        try:
            entries = os.listdir(folder)
            matched_stems = set()
            for entry in entries:
                e_path = os.path.join(folder, entry)
                if not os.path.isfile(e_path):
                    continue
                e_stem, e_ext = os.path.splitext(entry)
                if e_ext.lower() not in audio_exts:
                    continue
                if e_stem.lower() == curr_base:
                    continue  # Ignore companion file of exact same track (e.g. .wav alongside .mp3)

                e_clean = get_clean_title_stem(e_stem)
                is_same_release = False
                if e_clean == clean_stem and clean_stem:
                    is_same_release = True
                    matched_stems.add(e_stem.lower())
                    if re.search(r'\bInstrumental\b', e_stem, re.IGNORECASE):
                        has_companion_instrumental = True
                    elif re.search(r'\b(Extended|Club\s+Mix)\b', e_stem, re.IGNORECASE):
                        has_companion_extended = True
                    else:
                        has_companion_radio = True

                # If matches same release, check if it has a known total in its track tag
                if is_same_release and known_total is None:
                    try:
                        e_meta = load_track_metadata(e_path)
                        e_trk = str(e_meta.get('track', '')).strip()
                        m_tr = re.match(r'^(\d+)\s*/\s*(\d+)$', e_trk)
                        if m_tr and int(m_tr.group(2)) > 0:
                            known_total = int(m_tr.group(2))
                    except Exception:
                        pass

            if matched_stems:
                rel_count += len(matched_stems)
        except Exception:
            pass

    # 4. If an Instrumental version is present in the release (or current is Instrumental):
    # Instrumental is 3/3, Extended is 2/3, Radio is 1/3
    if is_instr or has_companion_instrumental:
        total = known_total or max(3, rel_count)
        if is_instr:
            num = single_num if single_num else 3
            return f"{num}/{total}"
        elif is_ext:
            num = single_num if single_num else 2
            return f"{num}/{total}"
        else:
            num = single_num if single_num else 1
            return f"{num}/{total}"

    # 5. Extended mix rule (no instrumental): 2/2 (or 2/known_total if multi-track release)
    if is_ext:
        num = single_num if single_num else 2
        total = known_total or max(num, 2, rel_count)
        return f"{num}/{total}"

    # 6. Radio edit with companion extended in same folder (no instrumental): 1/2
    if has_companion_extended:
        num = single_num if single_num else 1
        total = known_total or max(num, 2, rel_count)
        return f"{num}/{total}"

    # 7. Standard track with existing number or single: complete total
    num = single_num if single_num else 1
    total = known_total or max(num, rel_count, 1)
    return f"{num}/{total}"


def smart_fix_track(filepath, mode='all', comment_override=None):
    """
    Intelligent Tag & Artwork auto-fixer inspired by 01-Fixtag.py:
      - Extracts Publisher / Label from brackets in Title [Label] -> TPUB
      - Cleans title and formats Remix / Mix correctly
      - Normalizes and splits multi-artists (preserving duos like Dimitri Vegas & Like Mike)
      - Sets Album Artist equal to Artist
      - Copies cleaned title (stripping remix/extended mix tag) to Album tag
      - Sets year to current year if missing
      - Cleans comment tag: removes 'Delivered By Inflyte', URLs/links, and non-My-Genre clutter
      - Strips clutter & unwanted tags (USLT, TXXX:ENCODER..., TSSE, TENC, UNSYNCEDLYRICS)
      - Optimizes artwork to max 1400x1400 JPEG < 650KB as Front Cover
    """
    if not os.path.exists(filepath):
        return {'error': 'File not found'}

    if mode == 'fix_title_capitalize':
        return fix_title_capitalization_track(filepath)

    ext = os.path.splitext(filepath)[1].lower()
    
    meta = load_track_metadata(filepath)
    raw_cover = extract_cover_bytes(filepath)

    title = meta.get('title', '')
    if title == '-': title = ''
    artists = list(meta.get('artist', []))
    album = meta.get('album', '')
    if album == '-': album = ''
    album_artist = list(meta.get('album_artist', []))
    year = meta.get('year', '')
    if year == '-': year = ''
    track_num = meta.get('track', '')
    if track_num == '-': track_num = ''
    genre = list(meta.get('genre', []))
    comment = meta.get('comment', '')
    if comment == '-': comment = ''
    publisher = ''

    # If WAV/FLAC companion file is missing tags or cover art, inherit missing base metadata from its own paired MP3
    if ext in ('.wav', '.flac') and (not title or not artists or not raw_cover):
        stem = os.path.splitext(os.path.basename(filepath))[0]
        companion_mp3 = os.path.join(os.path.dirname(filepath), f"{stem}.mp3")
        if os.path.exists(companion_mp3):
            comp_meta = load_track_metadata(companion_mp3)
            if not title and comp_meta.get('title') and comp_meta.get('title') != '-':
                title = comp_meta['title']
            if not artists and comp_meta.get('artist'):
                artists = list(comp_meta['artist'])
            if not album_artist and comp_meta.get('album_artist'):
                album_artist = list(comp_meta['album_artist'])
            if not album and comp_meta.get('album') and comp_meta.get('album') != '-':
                album = comp_meta['album']
            if not year and comp_meta.get('year') and comp_meta.get('year') != '-':
                year = comp_meta['year']
            if not track_num and comp_meta.get('track') and comp_meta.get('track') != '-':
                track_num = comp_meta['track']
            if not genre and comp_meta.get('genre'):
                genre = list(comp_meta['genre'])
            if not comment and comp_meta.get('comment') and comp_meta.get('comment') != '-':
                comment = comp_meta['comment']
            if not raw_cover:
                raw_cover = extract_cover_bytes(companion_mp3)

    # If track still has no title or artist tags on disk, fall back to parsing its own filename
    if not title or not artists:
        fn_parsed = parse_filename_tags(meta.get('filename', os.path.basename(filepath)))
        if not title and fn_parsed.get('title') and fn_parsed.get('title') != '-':
            title = fn_parsed['title']
        if not artists and fn_parsed.get('artist'):
            artists = list(fn_parsed['artist'])
        if not publisher and fn_parsed.get('publisher'):
            publisher = fn_parsed['publisher']

    if comment_override is not None:
        comment = str(comment_override).strip()

    # Clean comment during Smart Fix ('all' or 'strip_junk'): keep only 'My Genre' codes + 'Extended'
    if mode in ('all', 'strip_junk'):
        comment = clean_comment_for_smart_fix(comment)
        if comment_override is None:
            try:
                auto_ext = settings.load_settings().get('auto_extended_comment', True)
            except Exception:
                auto_ext = True
            if auto_ext:
                test_ext_str = f"{meta.get('filename', os.path.basename(filepath))} {title}"
                if re.search(r'\b(Extended|Club Mix|Original Mix)\b', test_ext_str, flags=re.IGNORECASE) or re.search(r'[\(\[]\s*Extended', test_ext_str, flags=re.IGNORECASE):
                    if not re.search(r'\bExtended\b', comment, flags=re.IGNORECASE):
                        comment = f"{comment} Extended".strip() if comment else "Extended"

            # Automagic comment: Instrumental
            test_inst_str = f"{meta.get('filename', os.path.basename(filepath))} {title}"
            if re.search(r'\bInstrumental\b', test_inst_str, flags=re.IGNORECASE) or re.search(r'[\(\[]\s*Instrumental', test_inst_str, flags=re.IGNORECASE):
                if not re.search(r'\bInstrumental\b', comment, flags=re.IGNORECASE):
                    comment = f"{comment} Instrumental".strip() if comment else "Instrumental"

    # 0. Normalize Mashup terminology in Title and Album
    if title:
        title = normalize_mashup_title(title)
    if album:
        album = normalize_mashup_title(album)

    # 1. Process Title, Publisher ([Publisher] -> TPUB), and Featuring credits ((feat. X) -> Artist)
    if mode in ('all', 'extract_publisher', 'clean_title', 'format_artists', 'fix_mashups'):
        if title:
            # Extract publisher [Publisher]
            if mode in ('all', 'extract_publisher', 'clean_title'):
                pub_match = re.search(r'\[([^\]]+)\]', title)
                if pub_match:
                    cand = pub_match.group(1).strip()
                    if not re.search(r'^(?:feat\.?|ft\.?|featuring)\b', cand, flags=re.IGNORECASE) and cand.lower() not in ['remix', 'bootleg', 'edit', 'vip', 'mix', 'flip', 'extended', 'original mix']:
                        publisher = cand
                        title = (title[:pub_match.start()] + ' ' + title[pub_match.end():]).strip()

            # Also check filename for [Publisher] if not present in title tag
            if not publisher and mode in ('all', 'extract_publisher'):
                fname_str = meta.get('filename', os.path.basename(filepath))
                fn_pub_match = re.search(r'\[([^\]]+)\]', os.path.splitext(fname_str)[0])
                if fn_pub_match:
                    cand = fn_pub_match.group(1).strip()
                    if not re.search(r'^(?:feat\.?|ft\.?|featuring)\b', cand, flags=re.IGNORECASE) and cand.lower() not in ['remix', 'bootleg', 'edit', 'vip', 'mix', 'flip', 'extended', 'original mix', 'droploud', 'hypeddit', 'soundcloud', 'free dl', 'free download', '320kbps', 'hq', 'out now']:
                        publisher = cand

            # Extract parenthesized/bracketed (feat. X) / [feat. X] and unparenthesized feat. X from title into artists
            if mode in ('all', 'clean_title', 'format_artists', 'fix_mashups'):
                for fm in re.finditer(r'[\(\[]\s*(?:feat\.?|ft\.?|featuring)\s+([^\)\]]+)[\)\]]', title, flags=re.IGNORECASE):
                    feat_artist_str = fm.group(1).strip()
                    if feat_artist_str:
                        artists.append(feat_artist_str)
                title = re.sub(r'\s*[\(\[]\s*(?:feat\.?|ft\.?|featuring)\s+[^\)\]]+[\)\]]', '', title, flags=re.IGNORECASE).strip()

                for fm in re.finditer(r'\s+(?:feat\.?|ft\.?|featuring)\s+([^\(\[\]]+?)(?=\s*[\(\[]|\s+-\s+|$)', title, flags=re.IGNORECASE):
                    feat_artist_str = fm.group(1).strip()
                    if feat_artist_str:
                        artists.append(feat_artist_str)
                title = re.sub(r'\s+(?:feat\.?|ft\.?|featuring)\s+[^\(\[\]]+?(?=\s*[\(\[]|\s+-\s+|$)', '', title, flags=re.IGNORECASE).strip()

            # Handle remixes, anthems, edits, mashups, tools, revamps
            if mode in ('all', 'clean_title', 'fix_mashups'):
                remix_match = re.search(r'\(([^()]*(?:Remix|Anthem|Mix|Edit|Bootleg|VIP|Flip|Rework|Dub|Mashup|Tool|Re-?Vamp|Re-?Funk|Blend)[^()]*)\)', title, re.IGNORECASE)
                if remix_match:
                    remix_info = normalize_mashup_title(remix_match.group(1).strip())
                    title = re.sub(r'\s*\([^()]*(?:Remix|Anthem|Mix|Edit|Bootleg|VIP|Flip|Rework|Dub|Mashup|Tool|Re-?Vamp|Re-?Funk|Blend)[^()]*\)', '', title, flags=re.IGNORECASE).strip()
                    title = f"{title} ({remix_info})"

            title = re.sub(r'\s+', ' ', title).strip()

    # 2. Process Artist and Album Artist
    if mode in ('all', 'format_artists', 'clean_title', 'fix_mashups'):
        artist_raw_list = artists if artists else ([meta.get('artist_disp')] if meta.get('artist_disp') != '-' else [])
        if artist_raw_list:
            combined_art = " / ".join(artist_raw_list)
            protected = {
                'Dimitri Vegas & Like Mike': '___DVLM___',
                'Dimitri Vegas\\Like Mike': '___DVLM___',
                'Dimitri Vegas and Like Mike': '___DVLM___'
            }
            for name, ph in protected.items():
                combined_art = re.sub(re.escape(name), ph, combined_art, flags=re.IGNORECASE)

            split_parts = re.split(r'\s+(?:feat\.?|ft\.?|featuring|&|x|vs\.?|with)\s+|\s*[/,;]\s*', combined_art, flags=re.IGNORECASE)
            inv = {'___DVLM___': 'Dimitri Vegas & Like Mike'}
            deduped_artists = []
            seen_art = set()
            for a in split_parts:
                val = inv.get(a.strip(), a.strip())
                if val and val.lower() not in seen_art:
                    seen_art.add(val.lower())
                    deduped_artists.append(val)
            artists = deduped_artists

        # Check if title or filename indicates a Mashup / Bootleg / Edit / Flip / Tool
        mashup_creators = extract_mashup_creators(title)
        if not mashup_creators:
            mashup_creators = extract_mashup_creators(meta.get('filename', ''))

        if mashup_creators:
            album_artist = mashup_creators
        else:
            album_artist = list(artists)

    # 3. Copy cleaned Title to Album
    if mode in ('all', 'title_to_album'):
        if title:
            clean_album = re.sub(
                r'\s*[\(\[][^\)\]]*(?:Remix|RMX|Mix|Extended|Edit|Bootleg|VIP|Flip|Anthem|Rework|Dub|Mashup|Tool|Re-?Vamp|Re-?Funk|Blend|feat\.?|ft\.?|featuring)[^\)\]]*[\)\]]\s*'
                r'|\s*-\s*Extended(?:\s+Mix)?\s*$'
                r'|\s*-\s*[^-()]+?(?:Remix|RMX|Mix|Edit|Bootleg|VIP|Flip|Rework|Mashup)\s*$',
                '',
                title,
                flags=re.IGNORECASE
            ).strip()
            album = clean_album or title

    # 4. Set Year if empty
    if mode in ('all', 'set_year'):
        if not year or year == '-':
            year = str(datetime.datetime.now().year)

    # 5. Optimize artwork
    opt_cover = None
    if raw_cover and mode in ('all', 'optimize_cover'):
        opt_cover, _, _, _ = optimize_cover_image(raw_cover, max_dim=1400, max_kb=650)
    elif raw_cover:
        opt_cover = raw_cover

    # Automagic rules for comment:
    # 1. Bootleg -> Remix+
    # 2. BootMash -> Mashup
    # 3. Monstercat publisher -> Monstercat
    genre_tokens = []
    if isinstance(genre, list):
        for g in genre:
            genre_tokens.extend(re.split(r'[/\\,;]+', str(g)))
    elif genre:
        genre_tokens = re.split(r'[/\\,;]+', str(genre))
    genre_tokens = [t.strip() for t in genre_tokens if t.strip()]

    if any(t.lower() == 'bootleg' for t in genre_tokens) or re.search(r'\bBootleg\b', title, flags=re.IGNORECASE):
        comment = add_genre_to_comment_str(comment, 'Remix+')
    if any(t.lower() == 'bootmash' for t in genre_tokens) or re.search(r'\bBootMash\b', title, flags=re.IGNORECASE):
        comment = add_genre_to_comment_str(comment, 'Mashup')

    norm_genres = [re.sub(r'[\s\-_]+', '', t).lower() for t in genre_tokens]
    has_electro_house = any(n == 'electrohouse' for n in norm_genres) or any(re.search(r'\belectro\s*house\b', t, flags=re.IGNORECASE) for t in genre_tokens)
    has_electro_pure = any(t.strip().lower() == 'electro' for t in genre_tokens)

    if has_electro_house:
        comment = add_genre_to_comment_str(comment, 'ElectroHouse')
    elif has_electro_pure:
        comment = add_genre_to_comment_str(comment, 'Electro')

    if any(n == 'futurehouse' for n in norm_genres) or any(re.search(r'\bfuture\s*house\b', t, flags=re.IGNORECASE) for t in genre_tokens):
        comment = add_genre_to_comment_str(comment, 'FutureHouse')

    pub_test = f"{publisher} {meta.get('publisher', '')}".lower()
    fn_or_title_monstercat = bool(re.search(r'\[\s*Monstercat\s*\]', f"{meta.get('filename', os.path.basename(filepath))} {title}", flags=re.IGNORECASE))
    if 'monstercat' in pub_test or fn_or_title_monstercat:
        if not publisher:
            publisher = 'Monstercat'
        comment = add_genre_to_comment_str(comment, 'Monstercat')

    # 5b. Smart Track Numbering (Extended -> 2/2, Bootleg/Mashup -> 1/1, Companion scan -> 1/2, Complete totals)
    if mode in ('all', 'smart_track_number', 'fix_track_num'):
        track_num = deduce_smart_track_number(
            filepath=filepath,
            title=title,
            artists=artists,
            album=album,
            comment=comment,
            genre=genre,
            existing_track_num=track_num
        )

    # 6. Save metadata
    tags_payload = {
        'title': [title] if title else [],
        'artist': artists,
        'album_artist': album_artist if album_artist else artists,
        'album': [album] if album else [],
        'year': [year] if year else [],
        'track': [track_num] if track_num else [],
        'genre': genre,
        'comment': comment,
        'publisher': [publisher] if publisher else []
    }

    save_track_metadata(filepath, tags_payload, cover_bytes=opt_cover)

    # Explicitly purge clutter tags (encoder junk, unneeded tags, and fake text GEOB)
    # Retain genuine hidden binary tags (GEOB/PRIV) and valid DJ tags (BPM, INITIALKEY, etc.)
    try:
        if ext == '.mp3':
            audio = MP3(filepath)
            if audio.tags:
                audio.tags.delall('TSSE')
                audio.tags.delall('TENC')
                audio.tags.delall('USLT')
                unwanted_pfxs = ['MCDI', 'AENC', 'ETCO', 'MLLT', 'SYTC', 'TSSE', 'TENC', 'USLT', 'UNSYNCEDLYRICS',
                                 'TXXX:ENCODER', 'TXXX:encoder', 'TXXX:ENCODERSETTINGS', 'TXXX:major_brand', 'TXXX:minor_version', 'TXXX:compatible_brands']
                for key in list(audio.tags.keys()):
                    k_up = key.upper()
                    frame = audio.tags[key]
                    is_fake_geob = False
                    if k_up == 'TXXX:GEOB' or k_up.startswith('TXXX:GEOB'):
                        is_fake_geob = True
                    elif hasattr(frame, 'text'):
                        for t in frame.text:
                            s = str(t)
                            if s.startswith('GEOB(') or "data=b'" in s:
                                is_fake_geob = True
                                break
                    if is_fake_geob or any(pfx.upper() in k_up for pfx in unwanted_pfxs):
                        del audio.tags[key]
                if publisher:
                    audio.tags['TPUB'] = TPUB(encoding=3, text=[publisher])
                audio.save(v1=2, v2_version=3, v23_sep=None)
        elif ext == '.wav':
            audio = WAVE(filepath)
            if audio.tags:
                audio.tags.delall('TSSE')
                audio.tags.delall('TENC')
                audio.tags.delall('USLT')
                unwanted_pfxs = ['MCDI', 'AENC', 'ETCO', 'MLLT', 'SYTC', 'TSSE', 'TENC', 'USLT', 'UNSYNCEDLYRICS',
                                 'TXXX:ENCODER', 'TXXX:encoder', 'TXXX:ENCODERSETTINGS', 'TXXX:major_brand', 'TXXX:minor_version', 'TXXX:compatible_brands']
                for key in list(audio.tags.keys()):
                    k_up = key.upper()
                    frame = audio.tags[key]
                    is_fake_geob = False
                    if k_up == 'TXXX:GEOB' or k_up.startswith('TXXX:GEOB'):
                        is_fake_geob = True
                    elif hasattr(frame, 'text'):
                        for t in frame.text:
                            s = str(t)
                            if s.startswith('GEOB(') or "data=b'" in s:
                                is_fake_geob = True
                                break
                    if is_fake_geob or any(pfx.upper() in k_up for pfx in unwanted_pfxs):
                        del audio.tags[key]
                if publisher:
                    audio.tags['TPUB'] = TPUB(encoding=3, text=[publisher])
                audio.save(v2_version=3, v23_sep=None)
        elif ext == '.flac':
            audio = FLAC(filepath)
            unwanted_flac = ['USLT', 'UNSYNCEDLYRICS', 'TSSE', 'ENCODER']
            dirty = False
            for key in list(audio.keys()):
                k_up = key.upper()
                val_str = str(audio.get(key, ''))
                if (any(pfx in k_up for pfx in unwanted_flac) or
                    k_up == 'GEOB' or val_str.startswith('GEOB(') or "data=b'" in val_str):
                    del audio[key]
                    dirty = True
            if publisher:
                audio['PUBLISHER'] = [publisher]
                dirty = True
            if dirty:
                audio.save()
        elif ext in ('.m4a', '.alac', '.aac'):
            audio = MP4(filepath)
            if audio.tags is None:
                audio.add_tags()
            if publisher:
                audio['----:com.apple.iTunes:LABEL'] = [MP4FreeForm(publisher.encode('utf-8'))]
                audio.save()
        elif ext in ('.opus', '.ogg'):
            audio = OggOpus(filepath) if ext == '.opus' else OggVorbis(filepath)
            if publisher:
                audio['PUBLISHER'] = [publisher]
                audio.save()
    except Exception as e:
        print(f"[SmartFix] Notice while finalizing tags on {filepath}: {e}")

    return load_track_metadata(filepath)


# =========================================================================
# EXTENDED TAGS (MP3TAG STYLE) ENGINE
# =========================================================================

def get_extended_metadata(filepath):
    """
    Returns complete raw metadata tags and cover artwork details matching Mp3tag's Extended Tags dialog.
    """
    if not os.path.exists(filepath):
        return {'error': 'File not found'}

    ext = os.path.splitext(filepath)[1].lower()
    fname = os.path.basename(filepath)
    file_size_bytes = os.path.getsize(filepath)

    tags_list = []
    covers = []

    try:
        if ext in ('.flac', '.opus', '.ogg'):
            if ext == '.flac':
                audio = FLAC(filepath)
            elif ext == '.opus':
                audio = OggOpus(filepath)
            else:
                audio = OggVorbis(filepath)

            for k in audio.keys():
                if k.lower() in ('metadata_block_picture', 'coverart'):
                    continue
                if k.upper() == 'GEOB':
                    continue
                vals = audio.get(k, [])
                unpacked_vals = []
                is_junk = False
                for v in vals:
                    s_v = str(v)
                    if s_v.startswith('GEOB(') or "data=b'" in s_v:
                        is_junk = True
                        break
                    for sub in s_v.split('\x00'):
                        if sub.strip():
                            unpacked_vals.append(sub.strip())
                if is_junk:
                    continue
                val_str = " / ".join(unpacked_vals)
                tags_list.append({'field': k.upper(), 'value': val_str})

            pictures_to_process = []
            if ext == '.flac' and hasattr(audio, 'pictures'):
                pictures_to_process = list(audio.pictures)
            else:
                mbp = audio.get('METADATA_BLOCK_PICTURE', [])
                for b in mbp:
                    try:
                        pictures_to_process.append(Picture(base64.b64decode(b)))
                    except Exception:
                        pass
                if not pictures_to_process and audio.get('COVERART', []):
                    try:
                        p = Picture()
                        p.data = base64.b64decode(audio['COVERART'][0])
                        p.type = 3
                        p.mime = 'image/jpeg'
                        pictures_to_process.append(p)
                    except Exception:
                        pass

            for idx, pic in enumerate(pictures_to_process):
                img_data = pic.data
                width, height = pic.width, pic.height
                if (not width or not height) and img_data:
                    try:
                        with Image.open(io.BytesIO(img_data)) as im:
                            width, height = im.size
                    except Exception:
                        pass
                
                # Standardize to JPEG display
                opt_data, w_opt, h_opt, _ = optimize_cover_image(img_data)
                final_bytes = opt_data or img_data
                size_kb = round(len(final_bytes) / 1024, 1)
                type_name = PICTURE_TYPE_NAMES.get(pic.type, "Front Cover")
                b64_uri = f"data:image/jpeg;base64,{base64.b64encode(final_bytes).decode('utf-8')}"
                covers.append({
                    'index': idx + 1,
                    'total': len(pictures_to_process),
                    'mime': 'image/jpeg',
                    'width': w_opt or width or 0,
                    'height': h_opt or height or 0,
                    'size_kb': size_kb,
                    'type': type_name,
                    'image_b64': b64_uri
                })

        elif ext in ['.mp3', '.wav']:
            audio = MP3(filepath) if ext == '.mp3' else WAVE(filepath)
            id3 = audio.tags

            if id3:
                for key, frame in id3.items():
                    if key.startswith('APIC'):
                        img_data = frame.data
                        opt_data, w_opt, h_opt, _ = optimize_cover_image(img_data)
                        final_bytes = opt_data or img_data
                        size_kb = round(len(final_bytes) / 1024, 1)
                        type_name = PICTURE_TYPE_NAMES.get(frame.type, "Front Cover")
                        b64_uri = f"data:image/jpeg;base64,{base64.b64encode(final_bytes).decode('utf-8')}"
                        covers.append({
                            'index': len(covers) + 1,
                            'total': 1,
                            'mime': 'image/jpeg',
                            'width': w_opt or 0,
                            'height': h_opt or 0,
                            'size_kb': size_kb,
                            'type': type_name,
                            'image_b64': b64_uri
                        })
                    elif key.startswith('COMM'):
                        val = str(frame.text[0]) if (hasattr(frame, 'text') and frame.text) else str(frame)
                        tags_list.append({'field': 'COMMENT', 'value': val})
                    elif key.startswith('USLT'):
                        val = str(frame.text) if hasattr(frame, 'text') else str(frame)
                        tags_list.append({'field': 'LYRICS', 'value': val})
                    elif key.startswith('TXXX:'):
                        desc = frame.desc.upper() if frame.desc else 'TXXX'
                        if desc == 'GEOB':
                            continue
                        if hasattr(frame, 'text'):
                            unpacked_vals = []
                            is_junk = False
                            for t in frame.text:
                                for sub in str(t).split('\x00'):
                                    s = sub.strip()
                                    if s.startswith('GEOB(') or "data=b'" in s:
                                        is_junk = True
                                        break
                                    if s:
                                        unpacked_vals.append(s)
                            if is_junk:
                                continue
                            val = " / ".join(unpacked_vals)
                        else:
                            continue
                        tags_list.append({'field': desc, 'value': val})
                    else:
                        frame_id = key[:4]
                        # Hidden binary frames (GEOB, PRIV) or frames without human-readable text are NOT exposed as random text
                        if frame_id in ('GEOB', 'PRIV', 'MCDI', 'AENC') or not hasattr(frame, 'text'):
                            continue
                        std_name = ID3_REVERSE_MAP.get(frame_id, frame_id)
                        unpacked_vals = []
                        is_junk = False
                        for t in frame.text:
                            for sub in str(t).split('\x00'):
                                s = sub.strip()
                                if s.startswith('GEOB(') or "data=b'" in s:
                                    is_junk = True
                                    break
                                if s:
                                    unpacked_vals.append(s)
                        if is_junk:
                            continue
                        val = " / ".join(unpacked_vals)
                        tags_list.append({'field': std_name, 'value': val})

        elif ext in ('.m4a', '.aac'):
            audio = MP4(filepath)
            for k, vals in audio.items():
                if k == 'covr':
                    continue
                if k == 'trkn':
                    if vals and isinstance(vals[0], tuple):
                        t_num, t_tot = vals[0]
                        v_str = f"{t_num}/{t_tot}" if t_tot > 0 else str(t_num)
                    else:
                        v_str = str(vals)
                    tags_list.append({'field': 'TRACK', 'value': v_str})
                elif k == 'disk':
                    if vals and isinstance(vals[0], tuple):
                        d_num, d_tot = vals[0]
                        v_str = f"{d_num}/{d_tot}" if d_tot > 0 else str(d_num)
                    else:
                        v_str = str(vals)
                    tags_list.append({'field': 'DISCNUMBER', 'value': v_str})
                elif k.startswith('----:'):
                    parts = k.split(':')
                    field_name = parts[-1].upper() if len(parts) >= 3 else k
                    clean_vals = []
                    for v in vals:
                        if isinstance(v, (bytes, bytearray)):
                            clean_vals.append(v.decode('utf-8', errors='ignore'))
                        else:
                            clean_vals.append(str(v))
                    tags_list.append({'field': field_name, 'value': " / ".join(clean_vals)})
                else:
                    field_name = MP4_REVERSE_MAP.get(k, k.upper() if len(k) <= 4 and k.isalpha() else k)
                    clean_vals = []
                    for v in (vals if isinstance(vals, list) else [vals]):
                        if isinstance(v, (bytes, bytearray)):
                            clean_vals.append(v.decode('utf-8', errors='ignore'))
                        else:
                            clean_vals.append(str(v))
                    tags_list.append({'field': field_name, 'value': " / ".join(clean_vals)})

            covr_list = audio.get('covr', [])
            for idx, pic_bytes in enumerate(covr_list):
                raw_bytes = bytes(pic_bytes)
                width, height = 0, 0
                try:
                    with Image.open(io.BytesIO(raw_bytes)) as im:
                        width, height = im.size
                except Exception:
                    pass
                opt_data, w_opt, h_opt, _ = optimize_cover_image(raw_bytes)
                final_bytes = opt_data or raw_bytes
                size_kb = round(len(final_bytes) / 1024, 1)
                b64_uri = f"data:image/jpeg;base64,{base64.b64encode(final_bytes).decode('utf-8')}"
                covers.append({
                    'index': idx + 1,
                    'total': len(covr_list),
                    'mime': 'image/jpeg',
                    'width': w_opt or width or 0,
                    'height': h_opt or height or 0,
                    'size_kb': size_kb,
                    'type': "Front Cover",
                    'image_b64': b64_uri
                })

        tags_list.sort(key=lambda x: x['field'])

    except Exception as e:
        print(f"Error extracting extended metadata for {filepath}: {e}")

    return {
        'filepath': filepath,
        'filename': fname,
        'format': ext.upper().replace('.', ''),
        'file_size_bytes': file_size_bytes,
        'tags': tags_list,
        'covers': covers
    }


def save_extended_metadata(filepath, tags_list, cover_b64=None, delete_cover=False):
    """
    Saves a full list of arbitrary key-value tags and updated artwork to MP3, FLAC, or WAV.
    """
    if not os.path.exists(filepath):
        return {'error': 'File not found'}

    ext = os.path.splitext(filepath)[1].lower()

    cover_bytes = None
    if cover_b64 and ',' in cover_b64 and not delete_cover:
        try:
            raw_b64 = cover_b64.split(',', 1)[1]
            raw_bytes = base64.b64decode(raw_b64)
            cover_bytes, _, _, _ = optimize_cover_image(raw_bytes)
        except Exception as e:
            print("Error decoding cover b64:", e)

    # Automagic rules for extended tags:
    # 1. Bootleg genre -> Remix+ comment
    # 2. BootMash genre -> Mashup comment
    # 3. Monstercat publisher -> Monstercat comment
    pub_val = ''
    genre_val = ''
    comment_item = None
    for item in tags_list:
        f_name = str(item.get('field', '')).strip().upper()
        if f_name in ('PUBLISHER', 'ORGANIZATION', 'TPUB', 'LABEL'):
            pub_val = str(item.get('value', '')).strip()
        elif f_name in ('GENRE', 'TCON'):
            genre_val = str(item.get('value', '')).strip()
        elif f_name in ('COMMENT', 'COMM'):
            comment_item = item

    cur_comment = comment_item.get('value', '') if comment_item else ''
    updated_comment = cur_comment

    if 'monstercat' in pub_val.lower():
        updated_comment = add_genre_to_comment_str(updated_comment, 'Monstercat')
    if re.search(r'\bBootleg\b', genre_val, flags=re.IGNORECASE):
        updated_comment = add_genre_to_comment_str(updated_comment, 'Remix+')
    if re.search(r'\bBootMash\b', genre_val, flags=re.IGNORECASE):
        updated_comment = add_genre_to_comment_str(updated_comment, 'Mashup')

    norm_gv = re.sub(r'[\s\-_]+', '', genre_val).lower()
    if 'electrohouse' in norm_gv or re.search(r'\belectro\s*house\b', genre_val, flags=re.IGNORECASE):
        updated_comment = add_genre_to_comment_str(updated_comment, 'ElectroHouse')
    elif re.search(r'\belectro\b', genre_val, flags=re.IGNORECASE):
        updated_comment = add_genre_to_comment_str(updated_comment, 'Electro')

    if 'futurehouse' in norm_gv or re.search(r'\bfuture\s*house\b', genre_val, flags=re.IGNORECASE):
        updated_comment = add_genre_to_comment_str(updated_comment, 'FutureHouse')

    if updated_comment != cur_comment:
        if comment_item:
            comment_item['value'] = updated_comment
        else:
            tags_list.append({'field': 'COMMENT', 'value': updated_comment})

    try:
        if ext in ('.flac', '.opus', '.ogg'):
            if ext == '.flac':
                audio = FLAC(filepath)
            elif ext == '.opus':
                audio = OggOpus(filepath)
            else:
                audio = OggVorbis(filepath)

            audio.clear()
            for item in tags_list:
                f_name = str(item.get('field', '')).strip().upper()
                f_val = str(item.get('value', '')).strip()
                if f_name:
                    if isinstance(f_val, list):
                        parts = [str(p).strip() for p in f_val if str(p).strip()]
                    elif '\x00' in f_val:
                        parts = [p.strip() for p in f_val.split('\x00') if p.strip()]
                    elif ' / ' in f_val:
                        parts = [p.strip() for p in f_val.split(' / ') if p.strip()]
                    elif ' \\\\ ' in f_val:
                        parts = [p.strip() for p in f_val.split(' \\\\ ') if p.strip()]
                    elif '\\\\' in f_val:
                        parts = [p.strip() for p in f_val.split('\\\\') if p.strip()]
                    else:
                        parts = [f_val] if f_val else []
                    audio[f_name] = parts

            if delete_cover:
                if ext == '.flac':
                    audio.clear_pictures()
                else:
                    if 'METADATA_BLOCK_PICTURE' in audio: del audio['METADATA_BLOCK_PICTURE']
                    if 'COVERART' in audio: del audio['COVERART']
            elif cover_bytes:
                pic = Picture()
                pic.data = cover_bytes
                pic.type = 3
                pic.mime = 'image/jpeg'
                if ext == '.flac':
                    audio.clear_pictures()
                    audio.add_picture(pic)
                else:
                    audio['METADATA_BLOCK_PICTURE'] = [base64.b64encode(pic.write()).decode('ascii')]
            audio.save()

        elif ext in ['.mp3', '.wav']:
            audio = MP3(filepath) if ext == '.mp3' else WAVE(filepath)
            if audio.tags is None:
                audio.add_tags()
            
            existing_apic = []
            if not delete_cover and not cover_bytes:
                for k, v in audio.tags.items():
                    if k.startswith('APIC'):
                        existing_apic.append(v)

            # Preserve genuine hidden binary frames (e.g. Serato GEOB, Traktor PRIV) so DJ software keeps its data
            preserved_hidden_frames = []
            for k, v in audio.tags.items():
                if (k.startswith('GEOB') or k.startswith('PRIV')) and hasattr(v, 'data') and isinstance(v.data, (bytes, bytearray)):
                    preserved_hidden_frames.append(v)

            audio.tags.clear()
            audio.tags.version = (2, 3, 0)

            for item in tags_list:
                f_name = str(item.get('field', '')).strip().upper()
                f_val = str(item.get('value', '')).strip()
                if not f_name:
                    continue

                # Never write fake text GEOB or python repr clutter
                if f_name == 'GEOB' or f_val.startswith('GEOB(') or "data=b'" in f_val:
                    continue

                if isinstance(f_val, list):
                    parts = [str(p).strip() for p in f_val if str(p).strip()]
                elif '\x00' in f_val:
                    parts = [p.strip() for p in f_val.split('\x00') if p.strip()]
                elif ' / ' in f_val:
                    parts = [p.strip() for p in f_val.split(' / ') if p.strip()]
                elif ' \\\\ ' in f_val:
                    parts = [p.strip() for p in f_val.split(' \\\\ ') if p.strip()]
                elif '\\\\' in f_val:
                    parts = [p.strip() for p in f_val.split('\\\\') if p.strip()]
                else:
                    parts = [f_val] if f_val else []

                if f_name == 'COMMENT':
                    audio.tags.add(COMM(encoding=3, lang='eng', desc='', text=parts))
                elif f_name == 'LYRICS' or f_name == 'UNSYNCEDLYRICS':
                    audio.tags.add(USLT(encoding=3, lang='eng', desc='', text=f_val))
                elif f_name in ('YEAR', 'DATE'):
                    audio.tags.delall('TDRC')
                    audio.tags.delall('TDAT')
                    audio.tags.delall('TIME')
                    audio.tags.delall('TRDA')
                    audio.tags['TYER'] = TYER(encoding=3, text=parts[0] if parts else '')
                elif f_name in ID3_FIELD_MAP:
                    cls = ID3_FIELD_MAP[f_name]
                    audio.tags[cls.__name__] = cls(encoding=3, text=parts)
                else:
                    audio.tags.add(TXXX(encoding=3, desc=f_name, text=parts))

            if delete_cover:
                audio.tags.delall('APIC')
            elif cover_bytes:
                audio.tags.delall('APIC')
                audio.tags.add(APIC(encoding=3, mime='image/jpeg', type=3, desc='Cover', data=cover_bytes))
            else:
                for ap in existing_apic:
                    audio.tags.add(ap)

            # Restore preserved hidden binary frames for DJ software
            for hf in preserved_hidden_frames:
                audio.tags.add(hf)

            audio.save(v1=2, v2_version=3, v23_sep=None)

        elif ext in ('.m4a', '.aac'):
            audio = MP4(filepath)
            if audio.tags is None:
                audio.add_tags()

            existing_covr = audio.get('covr', []) if not delete_cover and not cover_bytes else []
            audio.clear()

            for item in tags_list:
                f_name = str(item.get('field', '')).strip()
                f_val = str(item.get('value', '')).strip()
                if not f_name or not f_val:
                    continue

                if isinstance(f_val, list):
                    parts = [str(p).strip() for p in f_val if str(p).strip()]
                elif '\x00' in f_val:
                    parts = [p.strip() for p in f_val.split('\x00') if p.strip()]
                elif ' / ' in f_val:
                    parts = [p.strip() for p in f_val.split(' / ') if p.strip()]
                elif ' \\\\ ' in f_val:
                    parts = [p.strip() for p in f_val.split(' \\\\ ') if p.strip()]
                elif '\\\\' in f_val:
                    parts = [p.strip() for p in f_val.split('\\\\') if p.strip()]
                else:
                    parts = [f_val] if f_val else []

                f_upper = f_name.upper()

                if f_upper in ('TRACK', 'TRACKNUMBER'):
                    try:
                        val_str = parts[0]
                        if '/' in val_str:
                            p1, p2 = val_str.split('/', 1)
                            audio['trkn'] = [(int(p1), int(p2))]
                        else:
                            audio['trkn'] = [(int(val_str), 0)]
                    except Exception:
                        pass
                elif f_upper in ('DISC', 'DISCNUMBER'):
                    try:
                        val_str = parts[0]
                        if '/' in val_str:
                            p1, p2 = val_str.split('/', 1)
                            audio['disk'] = [(int(p1), int(p2))]
                        else:
                            audio['disk'] = [(int(val_str), 0)]
                    except Exception:
                        pass
                elif f_upper == 'BPM':
                    try:
                        audio['tmpo'] = [int(float(parts[0]))]
                    except Exception:
                        pass
                elif f_upper in MP4_FIELD_MAP:
                    atom = MP4_FIELD_MAP[f_upper]
                    audio[atom] = parts
                elif f_name.startswith('----:'):
                    audio[f_name] = [MP4FreeForm(p.encode('utf-8')) for p in parts]
                else:
                    atom = f"----:com.apple.iTunes:{f_upper}"
                    audio[atom] = [MP4FreeForm(p.encode('utf-8')) for p in parts]

            if delete_cover:
                if 'covr' in audio:
                    del audio['covr']
            elif cover_bytes:
                audio['covr'] = [MP4Cover(cover_bytes, imageformat=MP4Cover.FORMAT_JPEG)]
            elif existing_covr:
                audio['covr'] = existing_covr

            audio.save()

    except Exception as e:
        print(f"Error saving extended metadata to {filepath}: {e}")
        return {'error': str(e)}

    return get_extended_metadata(filepath)


def sync_tags_between_files(source_filepath, target_filepaths):
    """
    Copies all metadata tags and artwork from source_filepath to target_filepaths (e.g. MP3 <-> FLAC).
    """
    if not os.path.exists(source_filepath):
        return {'error': 'Source file not found'}

    src_meta = get_extended_metadata(source_filepath)
    if 'error' in src_meta:
        return src_meta

    tags = src_meta.get('tags', [])
    covers = src_meta.get('covers', [])
    cover_b64 = covers[0]['image_b64'] if covers else None

    updated_targets = []
    for tgt in target_filepaths:
        if os.path.exists(tgt) and os.path.abspath(tgt) != os.path.abspath(source_filepath):
            res = save_extended_metadata(tgt, tags, cover_b64=cover_b64, delete_cover=(cover_b64 is None and len(covers) == 0))
            if 'error' not in res:
                updated_targets.append(load_track_metadata(tgt))

    return {
        'source': load_track_metadata(source_filepath),
        'updated_targets': updated_targets
    }


def extract_cover_bytes(filepath):
    """Extracts raw cover artwork bytes from an audio file."""
    ext = os.path.splitext(filepath)[1].lower()
    try:
        if ext == '.mp3':
            audio = MP3(filepath)
            if audio.tags:
                for k in audio.tags.keys():
                    if k.startswith('APIC'):
                        return audio.tags[k].data
        elif ext == '.flac':
            audio = FLAC(filepath)
            if audio.pictures:
                return audio.pictures[0].data
        elif ext == '.wav':
            audio = WAVE(filepath)
            if audio.tags:
                for k in audio.tags.keys():
                    if k.startswith('APIC'):
                        return audio.tags[k].data
        elif ext in ('.m4a', '.alac', '.aac'):
            audio = MP4(filepath)
            covr = audio.get('covr')
            if covr:
                return bytes(covr[0])
        elif ext in ('.opus', '.ogg'):
            audio = OggOpus(filepath) if ext == '.opus' else OggVorbis(filepath)
            mbp = audio.get('METADATA_BLOCK_PICTURE', [])
            if mbp:
                p = Picture(base64.b64decode(mbp[0]))
                return p.data
            elif audio.get('COVERART', []):
                return base64.b64decode(audio['COVERART'][0])
    except Exception as e:
        print(f"Error extracting cover bytes from {filepath}:", e)
    return None


def convert_audio_file(source_filepath, target_format="mp3"):
    """
    Converts audio file to MP3 (320kbps) or FLAC using ffmpeg.
    Strips default encoder metadata (COMPATIBLE_BRANDS, ENCODERSETTINGS, TSSE, etc.),
    syncs all metadata tags from the source file,
    and guarantees cover artwork is optimized to max 1400x1400 JPEG < 700KB.
    """
    if not os.path.exists(source_filepath):
        raise FileNotFoundError(f"Source file not found: {source_filepath}")

    target_format = target_format.lower().strip('.')
    if target_format not in ('mp3', 'flac', 'm4a'):
        raise ValueError("Target format must be 'mp3', 'flac', or 'm4a'.")

    src_ext = os.path.splitext(source_filepath)[1].lower().strip('.')
    if src_ext == target_format:
        raise ValueError(f"File is already in {target_format.upper()} format.")

    base_dir = os.path.dirname(source_filepath)
    stem = os.path.splitext(os.path.basename(source_filepath))[0]
    out_filepath = os.path.join(base_dir, f"{stem}.{target_format}")

    # Extract & optimize existing cover artwork from source file
    raw_cover = extract_cover_bytes(source_filepath)
    opt_cover = None
    if raw_cover:
        opt_cover, _, _, _ = optimize_cover_image(raw_cover, max_dim=1400, max_kb=700)

    # Build ffmpeg command matching user .bat scripts
    if target_format == 'mp3':
        cmd = [
            "ffmpeg", "-y", "-i", source_filepath,
            "-ab", "320k",
            "-map_metadata:s:a", "0:s:a",
            "-map_metadata:g", "0:g",
            "-metadata:g", "COMPATIBLE_BRANDS=",
            "-metadata:g", "ENCODERSETTINGS=",
            "-metadata:g", "MAJOR_BRAND=",
            "-metadata:g", "MINOR_VERSION=",
            "-metadata:g", "encoder=",
            "-write_xing", "0",
            "-id3v2_version", "3",
            "-vn",
            out_filepath
        ]
    elif target_format == 'm4a':
        cmd = [
            "ffmpeg", "-y", "-i", source_filepath,
            "-c:a", "aac",
            "-b:a", "320k",
            "-map_metadata", "0",
            "-metadata:g", "COMPATIBLE_BRANDS=",
            "-metadata:g", "ENCODERSETTINGS=",
            "-metadata:g", "MAJOR_BRAND=",
            "-metadata:g", "MINOR_VERSION=",
            "-metadata:g", "encoder=",
            "-vn",
            out_filepath
        ]
    else:  # flac
        cmd = [
            "ffmpeg", "-y", "-i", source_filepath,
            "-map_metadata", "0",
            "-metadata:g", "COMPATIBLE_BRANDS=",
            "-metadata:g", "ENCODERSETTINGS=",
            "-metadata:g", "MAJOR_BRAND=",
            "-metadata:g", "MINOR_VERSION=",
            "-metadata:g", "encoder=",
            "-vn",
            out_filepath
        ]

    # Run ffmpeg with hidden subprocess window on Windows
    startupinfo = None
    if os.name == 'nt':
        startupinfo = subprocess.STARTUPINFO()
        startupinfo.dwFlags |= subprocess.STARTF_USESHOWWINDOW

    res = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, startupinfo=startupinfo)
    if res.returncode != 0:
        err_msg = res.stderr.decode('utf-8', errors='ignore')
        raise RuntimeError(f"FFmpeg conversion failed: {err_msg}")

    # Sync and clean tags from source to target
    sync_tags_between_files(source_filepath, [out_filepath])

    # Clean residual encoder tags & apply optimized JPEG artwork
    if target_format == 'mp3':
        audio = MP3(out_filepath)
        if audio.tags:
            audio.tags.delall('TSSE')
            audio.tags.delall('TENC')
            if opt_cover:
                audio.tags.delall('APIC')
                audio.tags.add(APIC(encoding=3, mime='image/jpeg', type=3, desc='Cover', data=opt_cover))

            audio.save(v1=2, v2_version=3, v23_sep=None)
    elif target_format == 'flac':
        audio = FLAC(out_filepath)
        if 'ENCODER' in audio:
            del audio['ENCODER']
        if opt_cover:
            audio.clear_pictures()
            p = Picture()
            p.data = opt_cover
            p.type = 3
            p.mime = 'image/jpeg'
            audio.add_picture(p)
        audio.save(deleteid3=True)
    elif target_format == 'm4a':
        audio = MP4(out_filepath)
        if opt_cover:
            audio['covr'] = [MP4Cover(opt_cover, imageformat=MP4Cover.FORMAT_JPEG)]
        for k in list(audio.keys()):
            if any(pfx.lower() in k.lower() for pfx in ['encoder', 'tsse', 'uslt']):
                del audio[k]
        audio.save()

    return out_filepath


def rename_track_file(filepath, pattern="artist_title", tags_override=None):
    """
    Renames a track file on disk according to metadata tags and pattern preset.
    Supported patterns:
      - 'artist_title': "Artist - Title.ext" (First/primary artist)
      - 'all_artists_title': "Artist 1, Artist 2, Artist x - Title.ext" (All artists comma separated)
      - 'track_title': "01 - Title.ext"
      - 'track_artist_title': "01 - Artist - Title.ext"
    """
    if not os.path.exists(filepath):
        raise FileNotFoundError(f"File not found: {filepath}")

    ext = os.path.splitext(filepath)[1].lower()
    dir_path = os.path.dirname(os.path.abspath(filepath))

    meta = load_track_metadata(filepath)
    if tags_override:
        meta.update(tags_override)

    raw_artists = meta.get('artist', [])
    if isinstance(raw_artists, str):
        raw_artists = [raw_artists] if raw_artists and raw_artists != '-' else []

    artist_first = "Unknown"
    if raw_artists:
        first_raw = raw_artists[0]
        split_match = re.split(r'\s*(?:&|feat\.?|ft\.?|vs\.?|/|,)\s*', str(first_raw), flags=re.I)
        artist_first = split_match[0].strip() or "Unknown"
    elif meta.get('artist_disp') and meta.get('artist_disp') != '-':
        split_match = re.split(r'\s*(?:&|feat\.?|ft\.?|vs\.?|/|,)\s*', str(meta.get('artist_disp')), flags=re.I)
        artist_first = split_match[0].strip() or "Unknown"

    artists_all = ", ".join(raw_artists) if raw_artists else (meta.get('artist_disp') if meta.get('artist_disp') != '-' else "Unknown")

    title = meta.get('title', '')
    if not title or title == '-':
        title = os.path.splitext(os.path.basename(filepath))[0]

    track_raw = str(meta.get('track', '0')).split('/')[0].strip()
    digits = re.sub(r'\D', '', track_raw)
    try:
        track_num = int(digits) if digits else 1
        track_str = f"{track_num:02d}"
    except Exception:
        track_str = "01"

    safe = lambda s: re.sub(r'[<>:"/\\|?*]', '', str(s)).strip().rstrip('. ')

    s_first_artist = safe(artist_first)
    s_all_artists = safe(artists_all)
    s_title = safe(title)

    if pattern == 'all_artists_title':
        base_name = f"{s_all_artists} - {s_title}"
    elif pattern == 'track_title':
        base_name = f"{track_str} - {s_title}"
    elif pattern == 'track_artist_title':
        base_name = f"{track_str} - {s_first_artist} - {s_title}"
    else:  # 'artist_title' default
        base_name = f"{s_first_artist} - {s_title}"

    base_name = re.sub(r'\s+', ' ', base_name).strip(' -')
    if not base_name:
        base_name = os.path.splitext(os.path.basename(filepath))[0]

    new_name = f"{base_name}{ext}"
    new_path = os.path.join(dir_path, new_name)

    norm_src = os.path.normcase(os.path.abspath(filepath))
    norm_dst = os.path.normcase(os.path.abspath(new_path))

    # Exact same path and exact same case
    if os.path.abspath(filepath) == os.path.abspath(new_path) and os.path.basename(filepath) == os.path.basename(new_path):
        return filepath

    # Same file path case-insensitively (e.g. only capitalization or underscore changed on Windows)
    if norm_src == norm_dst:
        temp_name = f"__tmp_ren_{int(time.time()*1000)}_{uuid.uuid4().hex[:6]}{ext}"
        temp_path = os.path.join(dir_path, temp_name)
        try:
            os.replace(filepath, temp_path)
            os.replace(temp_path, new_path)
            return new_path
        except Exception as ex:
            if os.path.exists(temp_path) and not os.path.exists(filepath):
                os.replace(temp_path, filepath)
            raise ex

    # Collisions with another existing file
    if os.path.exists(new_path):
        base, e = os.path.splitext(new_path)
        i = 1
        candidate = f"{base} ({i}){e}"
        while os.path.exists(candidate) and os.path.normcase(os.path.abspath(candidate)) != norm_src:
            i += 1
            candidate = f"{base} ({i}){e}"
        new_path = candidate

    os.replace(filepath, new_path)
    return new_path
