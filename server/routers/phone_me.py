"""/v1/auth/me/phone: a person's own phone id and PIN (spec 5.4).

A PIN is a credential, so all three routes need a signed-in SESSION: a personal access token is refused, a full-access
one too (stricter than the spec, which names only the PIN routes). None of them says whether the id is locked.

The body of PUT /pin is read by hand, not through Pydantic: FastAPI's 422 for a wrong-typed field quotes the input back,
and the input is a PIN. Anything but exactly `{"pin": "<text>"}` (a number, null, a list, invalid JSON, an extra key) is
answered with the fixed pin_length sentence. Nothing here logs a body. (The weak-PIN sentence names "1234" as its own
example; no response ever carries the PIN the person sent.)"""
from __future__ import annotations

from fastapi import APIRouter, Depends, Request

from ..auth import deps
from ..http_errors import refusal
from ..phone import identity

router = APIRouter(prefix="/v1/auth/me/phone", tags=["phone"])

MESSAGES = {
    "length": ("pin_length", "A PIN is 4 to 8 digits."),
    "weak": ("pin_weak", "Pick a PIN that isn't one digit repeated or a straight run like 1234."),
}


def _view(ident: identity.Identity) -> dict:
    return {"phoneId": ident.phone_id, "pinSet": ident.pin_set_at is not None,
            "pinSetAt": ident.pin_set_at.isoformat() if ident.pin_set_at else None}


async def _pin_of(request: Request) -> str:
    """The `pin` string of the JSON body, or a fixed refusal for any other shape."""
    try:
        body = await request.json()
    except Exception:  # noqa: BLE001  (invalid JSON, bad bytes, a closed stream: all the same answer)
        body = None
    pin = body.get("pin") if isinstance(body, dict) and set(body) == {"pin"} else None
    if not isinstance(pin, str):
        raise refusal(422, *MESSAGES["length"])
    return pin


@router.get("")
async def get_phone(principal: deps.Principal = Depends(deps.require_session),
                    conn=Depends(deps.get_conn, scope="function")):
    return _view(await identity.ensure_identity(conn, principal.user_id))


@router.put("/pin")
async def put_pin(request: Request, principal: deps.Principal = Depends(deps.require_session),
                  conn=Depends(deps.get_conn, scope="function")):
    pin = await _pin_of(request)
    problem = identity.pin_problem(pin)
    if problem:
        raise refusal(422, *MESSAGES[problem])
    return _view(await identity.set_pin(conn, principal.user_id, pin))


@router.delete("/pin")
async def delete_pin(principal: deps.Principal = Depends(deps.require_session),
                     conn=Depends(deps.get_conn, scope="function")):
    return _view(await identity.remove_pin(conn, principal.user_id))
