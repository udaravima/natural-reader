from server.phone.projects import ProjectMenu, matches

PROJECTS = [("a", "Harbor Budget"), ("b", "Harbor Plan"), ("c", "Roads"), ("d", "Water")]


def test_exact_partial_and_recognition_errors_are_only_suggestions():
    assert matches("HARBOR, Budget!", PROJECTS) == PROJECTS[:1]
    assert matches("open the Harbor project", PROJECTS) == PROJECTS[:2]
    menu = ProjectMenu()
    assert menu.respond("Harbour Budget", PROJECTS) == (None, "Did you mean Harbor Budget? Say yes or no.")
    assert menu.respond("Yes, please.", PROJECTS) == ("a", "How can I help?")


def test_disambiguate_and_require_confirmation():
    menu = ProjectMenu()
    assert "2. Harbor Plan" in menu.respond("Harbor", PROJECTS)[1]
    assert "Harbor Plan" in menu.respond("two", PROJECTS)[1]
    assert menu.respond("no", PROJECTS)[0] is None
    assert menu.respond("yes", PROJECTS)[0] is None
    assert menu.respond("Secret", PROJECTS)[0] is None


def test_pages_are_call_local_and_recheck_membership():
    menu = ProjectMenu()
    assert "Water" not in menu.respond("List projects", PROJECTS)[1]
    assert "Water" in menu.respond("Next.", PROJECTS)[1]
    assert "Water" in menu.respond("1", PROJECTS)[1]
    assert ProjectMenu().respond("yes", PROJECTS)[0] is None
    assert menu.respond("yes", PROJECTS[:3])[0] is None
    assert menu.respond("yes", PROJECTS)[0] is None
