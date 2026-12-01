"""Reproduce the bundled Los Cerritos extraction from the credited UABCS datasets.

Run from the repository root: python scripts/import-tides.py
Requires network access; uses only Python's standard library.
"""
import calendar
import csv
import hashlib
import io
import json
import math
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
OFFSET = timezone(timedelta(hours=-7))
MONTHS = {name: i for i, name in enumerate(calendar.month_abbr) if name}
START = datetime(2026, 11, 1, tzinfo=OFFSET)
END = datetime(2028, 1, 1, tzinfo=OFFSET)


def fetch(url):
    with urlopen(url, timeout=40) as response:
        return response.read()


def get_file(record, name):
    item = next(f for f in record['files'] if f['key'] == name)
    blob = fetch(item['links']['self'])
    md5 = 'md5:' + hashlib.md5(blob).hexdigest()
    if md5 != item['checksum']:
        raise ValueError(f'Checksum mismatch: {name}')
    provenance = {'file': name, 'url': item['links']['self'],
                  'md5': md5.removeprefix('md5:'),
                  'sha256': hashlib.sha256(blob).hexdigest()}
    return blob.decode('utf-8-sig'), provenance


def main():
    samples = []
    sources = []
    for year, record_id, months in [(2026, 20817628, [11, 12]),
                                     (2027, 22921711, range(1, 13))]:
        record = json.loads(fetch(f'https://zenodo.org/api/records/{record_id}'))
        if record['metadata']['license']['id'] != 'cc-by-4.0':
            raise ValueError('Unexpected source license')
        readme, readme_hash = get_file(record, 'README.md')
        if 'GMT-7' not in readme or 'TPXO model mean sea level' not in readme:
            raise ValueError('Time zone or datum needs manual review')
        metadata, metadata_hash = get_file(record, 'estaciones_metadata.csv')
        station = next(row for row in csv.DictReader(io.StringIO(metadata))
                       if row[' Sitio'].strip() == 'Los Cerritos')
        if float(station['Latitud']) != 23.34123 or float(station[' Longitud']) != -110.221922:
            raise ValueError('Station location needs manual review')
        files = [readme_hash, metadata_hash]
        for month in months:
            name = f'MareasTPXO_{year}{month:02}.csv'
            content, provenance = get_file(record, name)
            files.append(provenance)
            for row in csv.DictReader(io.StringIO(content)):
                date_part, clock = row['fechas'].split(' ')
                day, month_name, source_year = date_part.split('-')
                hour, minute, second = map(int, clock.split(':'))
                instant = datetime(int(source_year), MONTHS[month_name], int(day),
                                   hour, minute, second, tzinfo=OFFSET)
                height = float(row['Los Cerritos'])
                if not math.isfinite(height) or abs(height) > 10:
                    raise ValueError('Invalid tidal elevation')
                samples.append((int(instant.timestamp()), round(height, 4)))
            print(f'Verified {name}')
        sources.append({'year': year, 'doi': f'10.5281/zenodo.{record_id}',
                        'url': f'https://zenodo.org/records/{record_id}',
                        'title': record['metadata']['title'],
                        'authors': [c['name'] for c in record['metadata']['creators']],
                        'license': 'CC BY 4.0', 'files': files})
    expected = list(range(int(START.timestamp()), int(END.timestamp()), 3600))
    if [s[0] for s in samples] != expected:
        raise ValueError('Missing, duplicate, out-of-order, or out-of-range samples')
    result = {'schemaVersion': 1, 'station': {'name': 'Los Cerritos', 'latitude': 23.34123,
              'longitude': -110.221922}, 'model': 'TPXO v10',
              'kind': 'astronomical prediction', 'datum': 'TPXO model mean sea level',
              'unit': 'm', 'sourceUtcOffsetSeconds': -25200, 'stepSeconds': 3600,
              'startTime': expected[0], 'endTime': expected[-1],
              'coverageStart': '2026-11-01', 'coverageEnd': '2027-12-31',
              'retrievedAt': datetime.now(timezone.utc).isoformat(),
              'adaptation': 'Los Cerritos column extracted; values rounded to 0.0001 m. Source GMT-7 timestamps converted to UTC epoch seconds. No interpolation.',
              'limitations': 'Astronomical tide model only, not observations or beach water depth. Excludes storm surge, pressure, wind setup, and wave-induced water-level changes. Hourly samples do not resolve exact high/low times.',
              'license': 'CC BY 4.0', 'licenseUrl': 'https://creativecommons.org/licenses/by/4.0/',
              'sources': sources, 'heights': [s[1] for s in samples]}
    target = ROOT / 'data' / 'tides.json'
    target.parent.mkdir(exist_ok=True)
    target.write_text(json.dumps(result, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')
    print(f'Saved {len(samples)} verified hourly samples to {target}')


if __name__ == '__main__':
    main()
