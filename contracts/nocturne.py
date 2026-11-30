# { "Depends": "py-genlayer:1jb45aa8ynh2a9c9xn3b7qqh8sm5q93hwfp7jqmwsfhh8jpz09h6" }
from genlayer import *
import datetime
import json

SITE = "%27-155.4681%2C19.825%2C4.205%27"
HORIZONS = "https://ssd.jpl.nasa.gov/api/horizons.api"
TARGETS = ("301", "499", "599", "699")
MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")


def parse_start(value: str) -> datetime.datetime:
    try:
        if len(value) != 13 or value[10] != "T":
            raise ValueError()
        start = datetime.datetime.fromisoformat(value + ":00")
        if start.isoformat(timespec="hours") != value or not 2000 <= start.year <= 2099:
            raise ValueError()
        return start
    except ValueError:
        raise gl.vm.UserError("Use a UTC hour in YYYY-MM-DDTHH format")


def api_url(body: str, start: datetime.datetime) -> str:
    stop = start + datetime.timedelta(hours=1)
    start_q = start.isoformat(timespec="minutes").replace("T", "%20").replace(":", "%3A")
    stop_q = stop.isoformat(timespec="minutes").replace("T", "%20").replace(":", "%3A")
    return (HORIZONS + "?format=json&COMMAND=" + body + "&MAKE_EPHEM=YES&EPHEM_TYPE=OBSERVER"
            "&OBJ_DATA=NO&CENTER=coord%40399&COORD_TYPE=GEODETIC&SITE_COORD=" + SITE
            + "&START_TIME=%27" + start_q + "%27&STOP_TIME=%27" + stop_q
            + "%27&STEP_SIZE=%2715%20m%27&QUANTITIES=4&CSV_FORMAT=YES&ANG_FORMAT=DEG")


def centidegrees(value: str) -> int:
    numeric = value.strip()
    negative = numeric.startswith("-")
    absolute = numeric[1:] if negative else numeric
    digits = absolute.split(".")
    if len(digits) != 2 or not all(part.isascii() and part.isdigit() for part in digits):
        raise ValueError("Invalid angle")
    scaled = int(digits[0]) * 100 + int((digits[1] + "00")[:2])
    if scaled > 9000 or (scaled == 9000 and any(c != "0" for c in digits[1][2:])):
        raise ValueError("Angle out of range")
    # Floor, preserving the conservative elevation threshold.
    return -scaled - int(any(c != "0" for c in digits[1][2:])) if negative else scaled


def expected_rows(start: datetime.datetime) -> list:
    rows = []
    for minute in range(0, 61, 15):
        tick = start + datetime.timedelta(minutes=minute)
        rows.append(f"{tick.year:04d}-{MONTHS[tick.month - 1]}-{tick.day:02d} {tick.hour:02d}:{tick.minute:02d}")
    return rows


def parse_response(body: str, start: datetime.datetime, status: int, payload: bytes) -> dict:
    if status != 200 or payload is None or len(payload) > 90000:
        raise ValueError("Source unavailable")
    data = json.loads(payload)
    response = data["result"]
    before, separator, table = response.partition("$$SOE")
    data_rows, end, _ = table.partition("$$EOE")
    if not separator or not end or not any(
        "Target body name:" in line and "(" + body + ")" in line for line in before.splitlines()
    ):
        raise ValueError("Unexpected Horizons table")
    actual_times = []
    elevations = []
    solar = []
    for line in data_rows.strip().splitlines():
        fields = line.split(",")
        if len(fields) != 6 or fields[-1].strip():
            raise ValueError("Unexpected Horizons row")
        actual_times.append(fields[0].strip())
        elevations.append(centidegrees(fields[4]))
        marker = fields[1].strip()
        if marker not in ("", "*", "C", "N", "A"):
            raise ValueError("Unexpected solar-presence marker")
        solar.append(marker or "NIGHT")
    if actual_times != expected_rows(start):
        raise ValueError("Unexpected Horizons sampling")
    return {"samples": elevations, "solar": solar}


def consensus_elevation(start: str, body: str) -> dict:
    def query():
        try:
            timestamp = parse_start(start)
            result = gl.nondet.web.get(api_url(body, timestamp))
            return json.dumps(parse_response(body, timestamp, result.status, result.body))
        except (ValueError, TypeError, AttributeError, KeyError):
            return ""

    accepted = gl.eq_principle.strict_eq(query)
    if not accepted:
        raise gl.vm.UserError("Horizons data was incomplete. Retry the requested check later")
    return json.loads(accepted)


class Nocturne(gl.Contract):
    total: u256
    windows: TreeMap[u256, str]
    calendar: TreeMap[str, u256]

    def __init__(self):
        self.total = u256(0)

    def _get(self, window_id: u256) -> dict:
        if window_id not in self.windows:
            raise gl.vm.UserError("Observing window does not exist")
        return json.loads(self.windows[window_id])

    @gl.public.view
    def count(self) -> u256:
        return self.total

    @gl.public.view
    def window(self, window_id: u256) -> str:
        return json.dumps(self._get(window_id))

    @gl.public.write
    def open_window(self, title: str, start: str, floor_degrees: u256) -> None:
        parse_start(start)
        title = title.strip()
        if not 1 <= len(title) <= 70 or not 10 <= floor_degrees <= 60:
            raise gl.vm.UserError("Provide a program title and a 10–60 degree elevation floor")
        scheduler = str(gl.message.sender_address)
        key = scheduler + "/" + start
        if key in self.calendar:
            raise gl.vm.UserError("This observatory program already has a window at that hour")
        self.total = u256(self.total + 1)
        self.calendar[key] = self.total
        self.windows[self.total] = json.dumps({
            "title": title, "start": start, "floor": int(floor_degrees), "scheduler": scheduler,
            "candidates": [], "state": "OPEN", "winner": "", "reason": "",
        })

    @gl.public.write
    def nominate(self, window_id: u256, target: str) -> None:
        window = self._get(window_id)
        applicant = str(gl.message.sender_address)
        if window["state"] != "OPEN" or len(window["candidates"]) >= 2:
            raise gl.vm.UserError("This window no longer accepts applications")
        if applicant == window["scheduler"] or target not in TARGETS:
            raise gl.vm.UserError("Use a separate applicant wallet and a supported target")
        if any(c["wallet"] == applicant or c["target"] == target for c in window["candidates"]):
            raise gl.vm.UserError("One application per wallet and target")
        observation = consensus_elevation(window["start"], target)
        window["candidates"].append({"wallet": applicant, "target": target,
                                     "samples": observation["samples"], "solar": observation["solar"],
                                     "floor": min(observation["samples"])})
        self.windows[window_id] = json.dumps(window)

    @gl.public.write
    def allocate(self, window_id: u256) -> None:
        window = self._get(window_id)
        if str(gl.message.sender_address) != window["scheduler"]:
            raise gl.vm.UserError("Only the scheduler can allocate this window")
        if window["state"] != "OPEN" or not window["candidates"]:
            raise gl.vm.UserError("Allocation requires an open window with an application")
        candidates = window["candidates"]
        dark = all(all(marker == "NIGHT" for marker in c["solar"]) for c in candidates)
        winner = ""
        best = -9001
        for candidate in candidates:
            floor = candidate["floor"]
            candidate["eligible"] = dark and floor >= window["floor"] * 100
            if candidate["eligible"] and floor > best:
                best = floor
                winner = candidate["wallet"]
        window["winner"] = winner
        window["state"] = "OFFERED" if winner else "UNALLOCATED"
        window["reason"] = "SELECTED" if winner else "TARGET_BELOW_FLOOR" if dark else "TWILIGHT"
        self.windows[window_id] = json.dumps(window)

    @gl.public.write
    def claim(self, window_id: u256) -> None:
        window = self._get(window_id)
        if window["state"] != "OFFERED" or str(gl.message.sender_address) != window["winner"]:
            raise gl.vm.UserError("Only the selected applicant can confirm an outstanding offer")
        window["state"] = "RESERVED"
        self.windows[window_id] = json.dumps(window)
