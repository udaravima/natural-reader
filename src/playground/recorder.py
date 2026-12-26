"""Bounded, in-memory line recording for a single playground run."""


def _start_recording(filename):
    import json
    import sys
    from itertools import islice
    from types import ModuleType

    rows = []
    remaining = 128 * 1024 - 64
    truncated = False

    def preview(value, nested=False):
        # Never call a student's __repr__ or iterate a custom collection.
        kind = type(value)
        if kind is str:
            return repr(value[:48])[:90] + ("..." if len(value) > 48 else "")
        if kind is int and value.bit_length() > 256:
            return "<large integer>"
        if kind is int or kind is float or kind is bool or value is None:
            return repr(value)
        if kind is bytes or kind is bytearray:
            return f"{len(value)} bytes: {value[:16].hex(' ')}"
        if kind is list or kind is tuple:
            if nested:
                return f"<{len(value)} items>"
            left, right = ("[", "]") if kind is list else ("(", ")")
            items = ", ".join(preview(v, True) for v in value[:6])
            return left + items[:90] + ("..." if len(value) > 6 or len(items) > 90 else "") + right
        if kind is dict or kind is set:
            return f"<{len(value)} entries>"
        return "<object>"

    def trace(frame, event, arg):
        nonlocal remaining, truncated
        if frame.f_code.co_filename != filename:
            return None
        if event not in ("line", "return", "exception"):
            return trace
        if len(rows) >= 200:
            truncated = True
            sys.settrace(None)
            return None
        values = []
        for name, value in islice(frame.f_locals.items(), 64):
            if type(name) is not str or name.startswith("__") or type(value) is ModuleType:
                continue
            values.append([name[:48], preview(value)])
            if len(values) == 12:
                break
        row = json.dumps([frame.f_lineno, event, frame.f_code.co_name[:64], values])
        remaining -= len(row) + 1
        if remaining < 0:
            truncated = True
            sys.settrace(None)
            return None
        rows.append(row)
        return trace

    def finish():
        sys.settrace(None)
        return '{"truncated":' + json.dumps(truncated) + ',"steps":[' + ",".join(rows) + ']}'

    sys.settrace(trace)
    return finish


globals().pop("_start_recording")(__file__)
