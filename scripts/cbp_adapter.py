try:
    from scripts.adapter_common import *
    from scripts.observation_contract import parse_time
except ModuleNotFoundError:
    from adapter_common import *
    from observation_contract import parse_time
def parse_cbp_observation(record, lane):
    raw = str(lane.get('update_time', '')).strip()
    if not raw or not record.get('date'):
        return None
    matched = re.search(r'At\s+(Noon|Midnight|\d{1,2}(?::\d{2})?\s*[ap]m)\s*(E[DS]T)?', raw, re.IGNORECASE)
    if not matched:
        return None
    clock, abbr = matched.groups()
    clock = clock.lower().replace(' ', '')
    if clock == 'noon':
        hh, mm = 12, 0
    elif clock == 'midnight':
        hh, mm = 0, 0
    else:
        tm = re.fullmatch(r'(\d{1,2})(?::(\d{2}))?(am|pm)', clock)
        if not tm:
            return None
        hh, mm = int(tm.group(1)) % 12 + (12 if tm.group(3) == 'pm' else 0), int(tm.group(2) or 0)
    try:
        month, day, year = (int(s) for s in record['date'].split('/'))
        zone = timezone(timedelta(hours=-4 if abbr and abbr.upper() == 'EDT' else -5)) if abbr else EASTERN
        dt = datetime(year, month, day, hh, mm, tzinfo=zone)
        # Port record's date may be current day even when last lane update is yesterday.
        timeparts = str(record.get('time', '')).split(':')
        if len(timeparts) >= 2:
            port_dt = datetime(year, month, day, int(timeparts[0]), int(timeparts[1]), tzinfo=zone)
            if dt > port_dt + timedelta(minutes=10):
                dt -= timedelta(days=1)
        return iso(dt)
    except (ValueError, TypeError):
        return None


def normalize_lane(lane, port):
    lane = lane if isinstance(lane,dict) else {}
    raw_status = str(lane.get('operational_status', '')).strip()
    lc_status = raw_status.lower()
    update = parse_cbp_observation(port, lane)
    try:
        minutes = int(lane['delay_minutes']) if type(lane.get('delay_minutes')) in (int,str) and str(lane.get('delay_minutes', '')).strip() else None
        if minutes is not None and not 0 <= minutes <= 720:
            minutes = None
    except (ValueError, TypeError, KeyError):
        minutes = None
    try:
        lanes = optional_integer(lane.get('lanes_open'))
    except (ValueError, TypeError, KeyError):
        lanes = None
    if 'closed' in lc_status:
        status, minutes = 'closed', None
    elif lc_status in ('n/a', 'not applicable'):
        status, minutes = 'not_applicable', None
    elif 'pending' in lc_status or not lc_status:
        status, minutes = 'unavailable', None
    elif minutes is not None:
        status = 'reported'
    else:
        status = 'unavailable'
    return {'minutes': minutes, 'status': status, 'observation_at': update, 'lanes_open': lanes,
            'reported_status': raw_status or None}


def optional_integer(value):
    try:
        if type(value) not in (int,str): return None
        result = int(value)
        return result if result >= 0 else None
    except (TypeError, ValueError):
        return None


def normalize_cbp(text):
    feed = json.loads(text)
    if not isinstance(feed, list):
        raise ValueError('CBP payload is not an array')
    groups = {}
    for port in feed:
        if not isinstance(port, dict): continue
        key = port_id(port.get('crossing_name', ''))
        if key not in CROSSING_NAMES or canonical(port.get('port_name', '')) != 'detroit':
            continue
        passenger = port.get('passenger_vehicle_lanes') or {}
        commercial = port.get('commercial_vehicle_lanes') or {}
        pedestrians = port.get('pedestrian_lanes') or {}
        record = {
            'source': 'CBP',
            'standard': normalize_lane(passenger.get('standard_lanes'), port),
            'nexus': normalize_lane(passenger.get('NEXUS_SENTRI_lanes'), port),
            'ready': normalize_lane(passenger.get('ready_lanes'), port),
            'commercial': normalize_lane(commercial.get('standard_lanes'), port),
            'fast': normalize_lane(commercial.get('FAST_lanes'), port),
            'pedestrian': normalize_lane(pedestrians.get('standard_lanes'), port),
            'passenger_max_lanes': optional_integer(passenger.get('maximum_lanes')),
            'commercial_max_lanes': optional_integer(commercial.get('maximum_lanes')),
            'published_port_hours': str(port.get('hours', '')).strip()[:100] or None,
            'port_status': str(port.get('port_status', '')).strip() or None,
            'notice': str(port.get('construction_notice', '')).strip()[:450] or None,
        }
        groups.setdefault(key, []).append(record)
    out = {k:r for k,rows in groups.items() if (r:=select_crossing(rows, ('standard','nexus','ready','commercial','fast','pedestrian'))) is not None}
    if not out:
        raise ValueError('CBP feed contains no matching Detroit crossings')
    return out


