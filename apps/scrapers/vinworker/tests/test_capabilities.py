import unittest

from ..capabilities import (CapabilityError, OFFICE_VPN, check_invariants, derive, missing_for, required_for,
                            sources_for)


class Derive(unittest.TestCase):
    def test_default_without_vpn_is_the_three_open_sources(self):
        self.assertEqual(derive(), ("scrape.copart", "scrape.iaai", "scrape.myauto"))

    def test_office_vpn_adds_autohelperbot_and_the_marker(self):
        caps = derive(office_vpn=True)
        self.assertEqual(caps, ("office-vpn", "scrape.autohelperbot", "scrape.copart", "scrape.iaai", "scrape.myauto"))

    def test_sources_restrict(self):
        self.assertEqual(derive(sources="myauto, copart", office_vpn=True),
                         ("office-vpn", "scrape.copart", "scrape.myauto"))

    def test_office_machine_serving_only_autohelperbot(self):
        self.assertEqual(derive(sources="autohelperbot", office_vpn=True), ("office-vpn", "scrape.autohelperbot"))

    def test_autohelperbot_source_without_vpn_is_an_error_not_a_silent_drop(self):
        with self.assertRaises(CapabilityError):
            derive(sources="autohelperbot", office_vpn=False)
        with self.assertRaises(CapabilityError):
            derive(sources="myauto,autohelperbot", office_vpn=False)

    def test_unknown_source_is_an_error(self):
        with self.assertRaises(CapabilityError):
            derive(sources="myauto,carfax")

    def test_explicit_wins_and_is_validated(self):
        self.assertEqual(derive(explicit="scrape.iaai, scrape.copart", office_vpn=True), ("scrape.copart", "scrape.iaai"))
        with self.assertRaises(CapabilityError):
            derive(explicit="scrape.autohelperbot")                    # no office-vpn
        self.assertEqual(derive(explicit="scrape.autohelperbot,office-vpn"), ("office-vpn", "scrape.autohelperbot"))
        with self.assertRaises(CapabilityError):
            derive(explicit="scrape.copart,bad name!")

    def test_office_vpn_is_never_inferred(self):
        # nothing but the flag adds it: not the sources, not a lone scrape.autohelperbot in an explicit list
        for caps in (derive(), derive(sources="copart"), derive(explicit="scrape.copart")):
            self.assertNotIn(OFFICE_VPN, caps)

    def test_invariants_standalone(self):
        with self.assertRaises(CapabilityError):
            check_invariants(["scrape.autohelperbot", "scrape.copart"])
        self.assertEqual(check_invariants(["b", "a", "a"]), ("a", "b"))

    def test_sources_for(self):
        self.assertEqual(sources_for(derive(office_vpn=True)), ("myauto", "copart", "iaai", "autohelperbot"))
        self.assertEqual(sources_for(derive()), ("myauto", "copart", "iaai"))


class RequiredFor(unittest.TestCase):
    def test_autohelperbot_needs_office_vpn_even_if_the_backend_forgot_to_say_so(self):
        job = {"id": 1, "source": "autohelperbot", "args": {"vin": "X"}}                # no capabilities field
        self.assertEqual(required_for(job), frozenset({"scrape.autohelperbot", OFFICE_VPN}))
        job2 = {"id": 1, "source": "autohelperbot", "capabilities": []}
        self.assertIn(OFFICE_VPN, required_for(job2))

    def test_listed_capabilities_are_added(self):
        job = {"id": 2, "source": "copart", "capabilities": ["scrape.copart", "gpu"]}
        self.assertEqual(required_for(job), frozenset({"scrape.copart", "gpu"}))

    def test_garbage_capabilities_field_is_ignored_not_trusted(self):
        job = {"id": 3, "source": "myauto", "capabilities": "scrape.nothing"}
        self.assertEqual(required_for(job), frozenset({"scrape.myauto"}))

    def test_missing_for(self):
        ahb = {"source": "autohelperbot"}
        self.assertEqual(missing_for(ahb, derive()), ["office-vpn", "scrape.autohelperbot"])
        self.assertEqual(missing_for(ahb, derive(office_vpn=True)), [])
        self.assertEqual(missing_for({"source": "copart"}, derive(sources="myauto")), ["scrape.copart"])


if __name__ == "__main__":
    unittest.main()
