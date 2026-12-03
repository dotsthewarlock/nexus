from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo
import re, json, csv, io
from html.parser import HTMLParser
UTC=timezone.utc
EASTERN=ZoneInfo("America/Toronto")
CROSSING_NAMES = {
    'ambassador': ('ambassador bridge',),
    'tunnel': ('windsor detroit tunnel', 'detroit windsor tunnel', 'windsor tunnel'),
    'gordie': ('gordie howe international bridge',),
}
PORT_NAMES = {'ambassador': 'Ambassador Bridge', 'tunnel': 'Windsor Tunnel', 'gordie': 'Gordie Howe International Bridge'}


def iso(dt):
    return dt.astimezone(UTC).isoformat(timespec='seconds').replace('+00:00', 'Z') if dt else None


def canonical(s):
    return re.sub(r'[^a-z0-9]+', ' ', str(s).casefold()).strip()


def port_id(name):
    slug = canonical(name)
    for key, aliases in CROSSING_NAMES.items():
        if any(alias in slug for alias in aliases):
            return key
    return None


def parse_datetime(raw):
    """CBSA timestamps: YYYY-MM-DD HH:mm EST/EDT (and other zones)."""
    raw = re.sub(r'\s+', ' ', str(raw).strip())
    match = re.search(r'(20\d\d[-/]\d{1,2}[-/]\d{1,2})\s+(\d{1,2}:\d{2})(?::\d{2})?\s*([A-Za-z]{2,4})?', raw)
    if not match:
        return None
    stamp, clock, zone = match.groups()
    try:
        parsed = datetime.strptime(stamp.replace('/', '-') + ' ' + clock, '%Y-%m-%d %H:%M')
    except ValueError:
        return None
    # Use the published timezone abbreviation, not a UTC-offset inferred from today's DST.
    hours = {'EST': -5, 'EDT': -4, 'CST': -6, 'CDT': -5, 'MST': -7, 'MDT': -6, 'PST': -8, 'PDT': -7, 'AST': -4, 'ADT': -3}
    if zone and zone.upper() in hours:
        return parsed.replace(tzinfo=timezone(timedelta(hours=hours[zone.upper()])))
    if not zone:
        return parsed.replace(tzinfo=EASTERN)
    return None



try:
    from scripts.observation_contract import parse_time
except ModuleNotFoundError:
    from observation_contract import parse_time

def select_crossing(rows, categories):
    if not rows: return None
    if all(row == rows[0] for row in rows): return rows[0]
    def clock(row, cat):
        raw=row.get(cat)
        return parse_time(raw.get('observation_at')) if isinstance(raw,dict) else None
    winners=[]
    for candidate in rows:
        dominates=True
        for other in rows:
            if candidate == other: continue
            newer=False
            for cat in categories:
                a,b=clock(candidate,cat),clock(other,cat)
                if a is None and b is not None or a is not None and b is not None and a < b:
                    dominates=False; break
                if a == b and candidate.get(cat) != other.get(cat):
                    dominates=False; break
                if a is not None and (b is None or a>b): newer=True
            if not newer: dominates=False
        if dominates: winners.append(candidate)
    return winners[0] if winners and all(x==winners[0] for x in winners) else None
