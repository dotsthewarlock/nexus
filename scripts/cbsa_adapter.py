try:
    from scripts.adapter_common import *
    from scripts.observation_contract import parse_time
except ModuleNotFoundError:
    from adapter_common import *
    from observation_contract import parse_time
def parse_wait(raw):
    raw = re.sub(r'\s+', ' ', str(raw)).strip().lower()
    if raw in ('no delay', 'no delays'):
        return {'status': 'reported', 'minutes': 0}
    if raw in ('closed', 'temporarily closed', 'lanes closed'):
        return {'status': 'closed', 'minutes': None}
    if raw in ('n/a', '--', '-', '', 'not applicable', 'update pending', 'unavailable'):
        return {'status': 'unavailable', 'minutes': None}
    if not re.fullmatch(r'(?:\d+\s*hours?\s*)?(?:\d+\s*minutes?|\d+\s*min)?', raw) or not re.search(r'\d', raw):
        return {'status': 'unavailable', 'minutes': None}
    hour = re.search(r'(\d+)\s*hours?', raw)
    minute = re.search(r'(\d+)\s*(?:minutes?|min)', raw)
    mins = int(hour.group(1)) * 60 if hour else 0
    mins += int(minute.group(1)) if minute else 0
    return {'status': 'reported', 'minutes': mins} if mins <= 720 else {'status': 'unavailable', 'minutes': None}


class RowParser(HTMLParser):
    """Capture cell text in table rows, regardless of incidental nested markup."""
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.rows = []
        self.row = None
        self.cell = None
        self.cell_depth = 0

    def handle_starttag(self, tag, attrs):
        if tag == 'tr':
            self.row = []
        elif tag in ('td', 'th') and self.row is not None:
            self.cell = []
            self.cell_depth = 1
        elif self.cell is not None:
            self.cell_depth += 1

    def handle_endtag(self, tag):
        if tag in ('td', 'th') and self.cell is not None:
            self.row.append(' '.join(''.join(self.cell).split()))
            self.cell = None
            self.cell_depth = 0
        elif tag == 'tr' and self.row is not None:
            self.rows.append(self.row)
            self.row = None
        elif self.cell is not None and self.cell_depth > 1:
            self.cell_depth -= 1

    def handle_data(self, data):
        if self.cell is not None:
            self.cell.append(data + ' ')


def normalize_cbsa_table_rows(rows):
    groups = {}
    structured = False
    invalid_timestamp = False
    for row in rows:
        if len(row) < 4:
            continue
        structured = True
        key = port_id(row[0])
        if not key:
            continue
        # Explicit 4-column table: crossing, commercial, travellers, updated.
        # Some editions put a location in a separate cell, thus use last 3 cells.
        commercial, traveller, stamp = row[-3], row[-2], row[-1]
        obs = parse_datetime(stamp)
        if obs is None:
            invalid_timestamp = True
            continue  # Reject ambiguous rows; never substitute retrieval time.
        reading = parse_wait(traveller)
        trucks = parse_wait(commercial)
        record = {'source': 'CBSA', 'standard': {**reading, 'observation_at': iso(obs), 'lanes_open': None},
                    'commercial': {**trucks, 'observation_at': iso(obs), 'lanes_open': None},
                    'nexus': None, 'port_status': None, 'notice': None}
        groups.setdefault(key, []).append(record)
    out = {k:r for k,rows in groups.items() if (r:=select_crossing(rows, ('standard','commercial'))) is not None}
    if not out:
        # Report only the existing rejection boundary. Unrelated crossing rows
        # (including headers) are not evidence of a mixed Windsor rejection.
        exc = ValueError('CBSA table has no matching dated Windsor crossings')
        try:
            exc.cbsa_normalization_reason = (
                'mixed_rejections' if groups and invalid_timestamp else
                'duplicate_conflict' if groups else
                'invalid_timestamp' if invalid_timestamp else
                'no_matching_crossing' if structured else 'insufficient_structure')
        except Exception:
            pass  # Optional telemetry must not replace the original error.
        raise exc
    return out


def normalize_cbsa_html(text):
    p = RowParser()
    p.feed(text)
    return normalize_cbsa_table_rows(p.rows)


def normalize_cbsa_csv(text):
    lines = list(csv.reader(io.StringIO(text)))
    # Feed editions can have an extra location column. Only accept rows with
    # an identified crossing, a valid published timestamp and a recognized wait.
    return normalize_cbsa_table_rows(lines)


def normalize_cbsa_nexus_hours(text):
    """Official CBSA offices directory: published *Canada-bound* NEXUS hours.

    Raw labels are preserved to avoid assigning unsupported holiday semantics.
    Published schedules never establish current physical lane availability.
    """
    payload = json.loads(text)
    offices = payload.get('offices') if isinstance(payload, dict) else None
    if not isinstance(offices, list):
        raise ValueError('CBSA office directory missing offices')
    result = {}
    for office in offices:
        if not isinstance(office, dict):
            continue
        key = port_id(office.get('name', ''))
        if not key:
            continue
        groups = []
        for group in office.get('hours', []):
            if not isinstance(group, dict) or 'nexus' not in str(group.get('labelEn', '')).lower():
                continue
            rows = []
            for row in group.get('officeHours', []):
                if not isinstance(row, dict):
                    continue
                rows.append({
                    'label': str(row.get('labelEn', '')).strip()[:120],
                    'start': str(row.get('start', '')).strip()[:10] or None,
                    'end': str(row.get('end', '')).strip()[:10] or None,
                    'custom': str(row.get('customEn', '')).strip()[:80] or None,
                })
            if rows:
                groups.append({'label': str(group.get('labelEn', ''))[:120], 'rows': rows})
        if groups:
            result[key] = {'source': 'CBSA', 'groups': groups}
    if not result:
        raise ValueError('No relevant NEXUS hours in CBSA office directory')
    return result


