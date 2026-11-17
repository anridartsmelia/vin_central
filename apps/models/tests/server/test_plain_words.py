"""Final polish 2026-10-21: plain names for providers and old apps, Georgian event fields, and the verdict's known server reasons."""
from __future__ import annotations

import asyncio
import json
import unittest

from platform_models.server import plain_words as pw


class PlainNames(unittest.TestCase):
    def test_english_card_text(self):
        self.assertEqual(pw.plain("Claude (language model)"), "Cloud language model")
        self.assertEqual(pw.plain("Anthropic's Claude, asked for a forecast through its API. Not yet scored here."),
                         "A cloud language model, asked for a forecast through its API. Not yet scored here.")
        s = pw.plain("Anthropic's Claude, reached over the internet with a spending cap, so the recent numbers are sent to Anthropic to get an answer.")
        self.assertEqual(s, "A cloud language model, reached over the internet with a spending cap, so the recent numbers are sent to the model provider to get an answer.")
        self.assertEqual(pw.plain("A break with the event register. Sent to Anthropic's API; without a key the screen says it is unavailable."),
                         "A break with the event register. Sent to the model provider's API; without a key the screen says it is unavailable.")
        self.assertEqual(pw.plain("A language model on a server we control (any OpenAI-compatible server, such as vLLM or Ollama), so data stays."),
                         "A language model on a server we control (any standard language-model server), so data stays.")

    def test_georgian_card_text(self):
        self.assertEqual(pw.plain("Claude (ენობრივი მოდელი)"), "ღრუბლოვანი ენობრივი მოდელი")
        s = pw.plain("Anthropic-ის Claude, ინტერნეტით, ხარჯვის ლიმიტით; ბოლო ციფრები პასუხის მისაღებად Anthropic-ს ეგზავნება.")
        self.assertNotIn("Anthropic", s)
        self.assertNotIn("Claude", s)
        self.assertTrue(s.startswith("ღრუბლოვანი ენობრივი მოდელი,"))
        self.assertNotIn("the model provider", pw.plain("იგზავნება Anthropic-ის API-ში"))

    def test_old_apps(self):
        # a bare name is an identifier the web app maps itself (appNames.ts, auction.ts sourceWords): kept
        self.assertEqual(pw.plain("Demand Lab"), "Demand Lab")
        self.assertEqual(pw.plain("vin-central"), "vin-central")
        self.assertEqual(pw.rewrite({"used_in": [{"app": "VIN Oracle", "label": "Shown in VIN Oracle"}], "source": "vin-central"}),
                         {"used_in": [{"app": "VIN Oracle", "label": "Shown in VIN Central"}], "source": "vin-central"})
        self.assertEqual(pw.plain("Numbers for buyers are in Demand Lab."), "Numbers for buyers are in VIN Central.")
        self.assertEqual(pw.rewrite({"aka": ["vin-central", "car record"]}), {"aka": ["VIN Central", "car record"]})
        self.assertEqual(pw.plain("Asking prices on myauto.ge, frozen from vin-central."), "Asking prices on myauto.ge, frozen from VIN Central.")

    def test_ids_paths_and_keys_are_kept(self):
        card = {"id": "claude", "related": ["claude", "analyst"], "code": ["demandlab/approaches/llm.py"],
                "name": {"en": "Claude (language model)"}, "Claude": 1}
        out = pw.rewrite(card)
        self.assertEqual(out["id"], "claude")
        self.assertEqual(out["related"], ["claude", "analyst"])
        self.assertEqual(out["code"], ["demandlab/approaches/llm.py"])
        self.assertEqual(out["name"]["en"], "Cloud language model")
        self.assertIn("Claude", out)                       # keys are never changed

    def test_untouched_bytes(self):
        raw = b'{"a":1,"b":"plain text"}'
        self.assertIs(pw.rewrite_bytes(raw), raw)
        self.assertIs(pw.rewrite_bytes(b"not json Claude"), b"not json Claude")


class Events(unittest.TestCase):
    EV = {"event_id": "EV-0031", "name": "Georgia replaces the 6-year ban with a ~5.6x excise hike", "kind": "rule", "direction": "down",
          "status": "open", "effective_date": "2026-04-02",
          "sentence": "From 2026-04-02 Georgia replaces ... is in force (down). This forecast does not yet include its effect; the range is widened on the low side.",
          "buyer_cost_delta": None, "analogue_sentence": "We have seen 2 similar event(s) (A, B); experience is not yet enough for a number."}

    def test_every_register_id_has_a_draft(self):
        self.assertEqual(sorted(pw.EVENT_NAME_KA), [f"EV-{i:04d}" for i in range(1, 34)])
        for v in pw.EVENT_NAME_KA.values():
            self.assertRegex(v, "[ა-ჿ]")

    def test_enrich_is_additive(self):
        body = {"asof": "2026-08-01", "events": [dict(self.EV)], "widen_low_pp": 5.0}
        out = pw.rewrite(body)
        e = out["events"][0]
        for k, v in self.EV.items():
            self.assertEqual(e[k], v, k)                   # the old shape is unchanged
        self.assertEqual(e["code"], "event_open")
        self.assertEqual(e["params"], {"name": self.EV["name"], "date": "2026-04-02", "direction": "down", "side": "low"})
        self.assertEqual(e["name_ka"], pw.EVENT_NAME_KA["EV-0031"])
        self.assertIn(pw.EVENT_NAME_KA["EV-0031"], e["sentence_ka"])
        self.assertIn("2026-04-02", e["sentence_ka"])
        self.assertNotIn("This forecast", e["sentence_ka"])
        self.assertTrue(e["analogue_sentence_ka"].startswith("მსგავსი მოვლენა"))
        self.assertIn("2-ჯერ", e["analogue_sentence_ka"])
        self.assertNotIn("(A, B)", e["analogue_sentence_ka"])

    def test_announced_and_unknown(self):
        e = pw.enrich_event({"event_id": "EV-9999", "name": "New rule", "direction": "up", "status": "announced", "effective_date": "2027-01-01",
                             "sentence": "x"})
        self.assertEqual(e["code"], "event_announced")
        self.assertIsNone(e["name_ka"])
        self.assertIn("New rule", e["sentence_ka"])        # an unknown entry keeps its register name inside the Georgian sentence
        self.assertEqual(e["params"]["side"], "high")


class Middleware(unittest.TestCase):
    def run_app(self, path: str, body: bytes, ctype: bytes = b"application/json"):
        sent = []

        async def app(scope, receive, send):
            await send({"type": "http.response.start", "status": 200, "headers": [(b"content-type", ctype), (b"content-length", str(len(body)).encode())]})
            await send({"type": "http.response.body", "body": body[:5], "more_body": True})
            await send({"type": "http.response.body", "body": body[5:]})

        async def send(m):
            sent.append(m)

        async def receive():
            return {"type": "http.request"}

        asyncio.run(pw.PlainWordsMiddleware(app)({"type": "http", "path": path}, receive, send))
        return sent

    def test_lab_answer_rewritten_with_new_length(self):
        body = json.dumps({"events": [Events.EV]}).encode()
        sent = self.run_app("/m/lab/api/events", body)
        out = b"".join(m.get("body", b"") for m in sent if m["type"] == "http.response.body")
        hdrs = dict(sent[0]["headers"])
        self.assertEqual(int(hdrs[b"content-length"]), len(out))
        self.assertEqual(json.loads(out)["events"][0]["name_ka"], pw.EVENT_NAME_KA["EV-0031"])

    def test_other_paths_and_types_pass(self):
        body = b'{"name":"Claude"}'
        for path, ctype in (("/m/vin/answer", b"application/json"), ("/m/lab/api/x", b"text/html")):
            sent = self.run_app(path, body, ctype)
            self.assertEqual(b"".join(m.get("body", b"") for m in sent if m["type"] == "http.response.body"), body)


class ServerReasons(unittest.TestCase):
    def test_known_and_unknown(self):
        from platform_models.server.vin import verdict
        r = verdict.server_reason("No repair estimate. It comes from the damage assessment in vin-central, which is not wired into this system yet.")
        self.assertEqual(r["code"], "server")              # Nest drops 'server' reasons when repair is not known: kept
        self.assertEqual(r["vars"]["why"], "no_repair")
        self.assertNotIn("vin-central", r["text"])
        self.assertIn("vin-central", r["vars"]["server_text"])
        r = verdict.server_reason("No repair figure: vin-central has none for this car and none was entered. Enter one, or the bid is not usable.")
        self.assertEqual((r["code"], r["vars"]["why"]), ("server", "no_repair"))
        self.assertEqual(verdict.server_reason("no resale forecast for this car, so no bid can be formed")["vars"]["why"], "no_resale")
        r = verdict.server_reason("something else")
        self.assertEqual(r, {"code": "server", "vars": {}, "text": "something else", "text_lang": "en"})


if __name__ == "__main__":
    unittest.main()
