import os
import re
import shutil
import copy

from mutagen.mp3 import MP3
from mutagen.flac import FLAC, Picture
from mutagen.wave import WAVE
from mutagen.mp4 import MP4, MP4Cover, MP4FreeForm
from mutagen.id3 import ID3, TIT2, TRCK, COMM, TPE1, TYER, TDAT, TPOS, TCON, APIC

from audio_engine import get_tag_list, get_tag_display, get_comment_text, optimize_cover_image
import settings


def format_extended_title(title):
    """
    Formats track titles cleanly to merge Extended Remix/Mix variations.
    Handles 'someone Remix' -> 'someone Extended Remix', 'someone RMX' -> 'someone Extended Remix',
    and avoids double 'someone Remix Extended Mix'.
    """
    if not title:
        return "Unknown (Extended Mix)"
    
    t = str(title).strip()
    
    # Strip any trailing standalone '(Extended Mix)' or '(Extended)' if we already have another parenthesized remix
    t = re.sub(r'\s*[\(\[]\s*Extended\s*(?:Mix|Version)?\s*[\)\]]', '', t, flags=re.I).strip()
    t = re.sub(r'\s*[\(\[]\s*(?:Radio|Original|Clean|Short|Official|Single)\s*(?:Edit|Mix|Version)?\s*[\)\]]', '', t, flags=re.I).strip()

    def remix_replacer(match):
        content = match.group(1).strip()
        if re.search(r'\bExtended\b', content, re.I):
            return f"({content})"
        if re.search(r'\bRMX\b', content, re.I):
            content = re.sub(r'\bRMX\b', 'Extended Remix', content, flags=re.I)
            return f"({content})"
        if re.search(r'\bRemix\b', content, re.I):
            content = re.sub(r'\bRemix\b', 'Extended Remix', content, flags=re.I)
            return f"({content})"
        if re.search(r'\bVIP\b', content, re.I):
            content = re.sub(r'\bVIP\b', 'Extended VIP', content, flags=re.I)
            return f"({content})"
        if re.search(r'\bBootleg\b', content, re.I):
            content = re.sub(r'\bBootleg\b', 'Extended Bootleg', content, flags=re.I)
            return f"({content})"
        if re.search(r'\bClub\s*Mix\b', content, re.I):
            content = re.sub(r'\bClub\s*Mix\b', 'Extended Club Mix', content, flags=re.I)
            return f"({content})"
        if re.search(r'\bMix\b', content, re.I):
            content = re.sub(r'\bMix\b', 'Extended Mix', content, flags=re.I)
            return f"({content})"
        return f"({content} Extended Mix)"

    remix_pattern = re.compile(r'[\(\[]([^\)\]]*?(?:Remix|RMX|Bootleg|VIP|Club\s*Mix|Mix)[^\)\]]*?)[\)\]]', re.I)
    
    if remix_pattern.search(t):
        t = remix_pattern.sub(remix_replacer, t)
        t = re.sub(r'\s*[\(\[]\s*Extended\s*Mix\s*[\)\]]\s*[\(\[]\s*Extended\s*Mix\s*[\)\]]', ' (Extended Mix)', t, flags=re.I)
        return t.strip()

    return f"{t} (Extended Mix)".strip()


def get_date_parts(radio_tags):
    if 'TDRC' in radio_tags:
        m = re.match(r'(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?', str(radio_tags['TDRC']).strip())
        if m:
            y, mo, d = m.groups()
            if mo and d:
                return (y, f"{d}{mo}")
            return (y, None)
    y = str(radio_tags['TYER']).strip() if 'TYER' in radio_tags else None
    dm = str(radio_tags['TDAT']).strip() if 'TDAT' in radio_tags else None
    return (y, dm)


def extract_radio_cover_bytes(radio_file):
    """Extracts raw cover artwork bytes from radio file."""
    try:
        audio = MP3(radio_file)
        if audio.tags:
            for k in audio.tags.keys():
                if k.startswith('APIC'):
                    return audio.tags[k].data
    except Exception as e:
        print("Error reading radio cover:", e)
    return None


def apply_common_tags_id3(target, source, opt_cover_bytes=None, is_wav=False):
    for k, v in source.items():
        if not k.startswith('APIC'):
            target[k] = copy.deepcopy(v)

    target.delall('TDRC')
    y, dm = get_date_parts(source)
    if y:
        target['TYER'] = TYER(encoding=3, text=y)
    if dm:
        target['TDAT'] = TDAT(encoding=3, text=dm)
        
    if 'TIT2' in target:
        original_title = get_tag_display(target, 'TIT2')
        target['TIT2'] = TIT2(encoding=3, text=format_extended_title(original_title))
        
    target['TRCK'] = TRCK(encoding=3, text='2/2')
    if 'TPOS' not in target:
        target['TPOS'] = TPOS(encoding=3, text='1/1')
        
    existing_comm = get_comment_text(source)
    if existing_comm:
        new_comm = existing_comm if re.search(r'\bExtended\b', existing_comm, re.I) else f"{existing_comm} Extended".strip()
    else:
        new_comm = "Extended"
    target.delall("COMM")
    target.add(COMM(encoding=3, lang='eng', desc='', text=[new_comm]))

    # Apply optimized cover artwork (< 1400x1400 JPEG < 700KB)
    target.delall('APIC')
    if opt_cover_bytes:
        target.add(APIC(encoding=3, mime='image/jpeg', type=3, desc='Cover', data=opt_cover_bytes))


def rename_file(audio, ext, filepath, target_folder=None):
    """Renames file using ONLY the first artist (e.g. 'Sandro Silva - Title (Extended Mix).ext')."""
    first_artist = "Unknown"
    title = "Unknown"
    try:
        if ext == '.flac':
            artists = audio.get('ARTIST', ['Unknown'])
            raw = artists[0] if (isinstance(artists, list) and artists) else str(artists)
            first_artist = re.split(r'\s*(?:&|feat\.?|ft\.?|vs\.?|/|,)\s*', str(raw), flags=re.I)[0].strip() or "Unknown"
            title = audio.get('TITLE', ['Unknown'])[0]
        elif ext == '.m4a':
            artists = audio.get('\xa9ART', ['Unknown'])
            raw = artists[0] if (isinstance(artists, list) and artists) else str(artists)
            first_artist = re.split(r'\s*(?:&|feat\.?|ft\.?|vs\.?|/|,)\s*', str(raw), flags=re.I)[0].strip() or "Unknown"
            titles = audio.get('\xa9nam', ['Unknown'])
            title = titles[0] if (isinstance(titles, list) and titles) else str(titles)
        else:
            artists = get_tag_list(audio.tags, 'TPE1')
            raw = artists[0] if artists else "Unknown"
            first_artist = re.split(r'\s*(?:&|feat\.?|ft\.?|vs\.?|/|,)\s*', str(raw), flags=re.I)[0].strip() or "Unknown"
            title = get_tag_display(audio.tags, 'TIT2') or "Unknown"
    except Exception:
        pass

    safe = lambda s: re.sub(r'[<>:"/\\|?*]', '', s).strip()
    new_name = f"{safe(first_artist)} - {safe(title)}{ext}"
    dir_path = target_folder if (target_folder and os.path.isdir(target_folder)) else os.path.dirname(filepath)
    new_path = os.path.join(dir_path, new_name)

    norm_src = os.path.normcase(os.path.abspath(filepath))
    norm_dst = os.path.normcase(os.path.abspath(new_path))

    if norm_src == norm_dst:
        return filepath

    if os.path.exists(new_path):
        try:
            if os.path.samefile(filepath, new_path):
                return filepath
        except Exception:
            pass

        base, e = os.path.splitext(new_path)
        i = 1
        candidate = f"{base} ({i}){e}"
        while os.path.exists(candidate):
            try:
                if os.path.samefile(filepath, candidate):
                    return candidate
            except Exception:
                pass
            i += 1
            candidate = f"{base} ({i}){e}"
        new_path = candidate

    try:
        shutil.move(filepath, new_path)
        return new_path
    except Exception as e:
        print("Error moving/renaming file:", e)
        return filepath


def process_extended_mix(radio_file, extended_files, flac_dest="", wav_dest=""):
    """Auto-tags target files using Radio Edit source track metadata and optimized cover artwork."""
    if not radio_file or not os.path.exists(radio_file):
        raise ValueError("Invalid Radio Edit source track file.")

    cfg = settings.load_settings()
    move_flac = cfg.get('move_flac_enabled', True)
    move_wav = cfg.get('move_wav_enabled', True)

    radio = MP3(radio_file)
    raw_cover = extract_radio_cover_bytes(radio_file)
    opt_cover = None
    if raw_cover:
        opt_cover, _, _, _ = optimize_cover_image(raw_cover)

    results = []

    for filepath in extended_files:
        if not os.path.exists(filepath):
            continue
        ext = os.path.splitext(filepath)[1].lower()

        if ext == '.mp3':
            t = MP3(filepath)
            t.delete()
            t.save()
            t = MP3(filepath)
            if t.tags is None:
                t.add_tags()
            t.tags.version = (2, 3, 0)
            apply_common_tags_id3(t.tags, radio.tags, opt_cover_bytes=opt_cover)
            t.save(v1=2, v2_version=3, v23_sep=None)
            new_p = rename_file(t, '.mp3', filepath, None)
            results.append(new_p)

        elif ext == '.wav':
            t = WAVE(filepath)
            t.delete()
            t.save()
            t = WAVE(filepath)
            if t.tags is None:
                t.add_tags()
            apply_common_tags_id3(t.tags, radio.tags, opt_cover_bytes=opt_cover, is_wav=True)
            t.save(v2_version=3, v23_sep=None)
            dest = wav_dest if (move_wav and wav_dest and os.path.isdir(wav_dest)) else None
            new_p = rename_file(t, '.wav', filepath, dest)
            results.append(new_p)

        elif ext == '.flac':
            t = FLAC(filepath)
            t.clear()
            t.clear_pictures()
            r = radio.tags
            mapping = {
                'TALB': 'ALBUM', 'TCON': 'GENRE', 'TPUB': 'PUBLISHER',
                'TSRC': 'ISRC', 'TCOP': 'COPYRIGHT', 'TPE2': 'ALBUMARTIST',
                'TCOM': 'COMPOSER', 'USLT::eng': 'LYRICS', 'TOPE': 'ORIGINALARTIST'
            }
            for id3, flac in mapping.items():
                vals = get_tag_list(r, id3)
                if vals:
                    t[flac] = vals

            artist_vals = get_tag_list(r, 'TPE1')
            if artist_vals:
                t['ARTIST'] = artist_vals

            y, dm = get_date_parts(r)
            if y:
                t['DATE'] = f"{y}-{dm[2:]}-{dm[:2]}" if (dm and len(dm) == 4) else y
                
            tit2_val = get_tag_display(r, 'TIT2')
            if tit2_val:
                t['TITLE'] = format_extended_title(tit2_val)
                
            t['TRACKNUMBER'] = '2/2'
            t['TRACKTOTAL'] = '2'
            
            existing_comm = get_comment_text(r)
            if existing_comm:
                new_comm = existing_comm if re.search(r'\bExtended\b', existing_comm, re.I) else f"{existing_comm} Extended".strip()
            else:
                new_comm = "Extended"
            t['COMMENT'] = [new_comm]

            if opt_cover:
                p = Picture()
                p.data = opt_cover
                p.type = 3
                p.mime = 'image/jpeg'
                t.add_picture(p)

            t.save(deleteid3=True)
            dest = flac_dest if (move_flac and flac_dest and os.path.isdir(flac_dest)) else None
            new_p = rename_file(t, '.flac', filepath, dest)
            results.append(new_p)

        elif ext == '.m4a':
            t = MP4(filepath)
            t.clear()
            r = radio.tags
            tit2_val = get_tag_display(r, 'TIT2')
            if tit2_val:
                t['\xa9nam'] = [format_extended_title(tit2_val)]
            artist_vals = get_tag_list(r, 'TPE1')
            if artist_vals:
                t['\xa9ART'] = artist_vals
            album_artist = get_tag_list(r, 'TPE2') or artist_vals
            if album_artist:
                t['aART'] = album_artist
            alb_vals = get_tag_list(r, 'TALB')
            if alb_vals:
                t['\xa9alb'] = alb_vals
            gen_vals = get_tag_list(r, 'TCON')
            if gen_vals:
                t['\xa9gen'] = gen_vals
            y, dm = get_date_parts(r)
            if y:
                t['\xa9day'] = [f"{y}-{dm[2:]}-{dm[:2]}" if (dm and len(dm) == 4) else y]
            t['trkn'] = [(2, 2)]
            existing_comm = get_comment_text(r)
            if existing_comm:
                new_comm = existing_comm if re.search(r'\bExtended\b', existing_comm, re.I) else f"{existing_comm} Extended".strip()
            else:
                new_comm = "Extended"
            t['\xa9cmt'] = [new_comm]
            pub_vals = get_tag_list(r, 'TPUB')
            if pub_vals:
                t['----:com.apple.iTunes:LABEL'] = [MP4FreeForm(pub_vals[0].encode('utf-8'))]
            if opt_cover:
                t['covr'] = [MP4Cover(opt_cover, imageformat=MP4Cover.FORMAT_JPEG)]
            t.save()
            new_p = rename_file(t, '.m4a', filepath, None)
            results.append(new_p)

    return results
