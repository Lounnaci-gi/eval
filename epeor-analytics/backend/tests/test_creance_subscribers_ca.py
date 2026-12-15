import unittest
from unittest.mock import patch

from backend import main


class CreanceSubscribersCATests(unittest.TestCase):
    def test_ca_partitions_paid_and_unpaid_without_credits(self):
        invoices = [
            {
                "NUMAB": "B60051",
                "TYPE": "E",
                "PERIODE": "0001",
                "TYPABON": "15",
                "MONTTC": 100,
                "TIMBRE": 0,
                "DATSAISIE": "20260405",
                "DATREG": "20260410",
            },
            {
                "NUMAB": "B60052",
                "TYPE": "E",
                "PERIODE": "0001",
                "TYPABON": "15",
                "MONTTC": 50,
                "TIMBRE": 0,
                "DATSAISIE": "20260406",
                "DATREG": "",
            },
            {
                "NUMAB": "B60054",
                "TYPE": "X",
                "PERIODE": "0001",
                "TYPABON": "15",
                "MONTTC": 999,
                "TIMBRE": 0,
                "DATSAISIE": "20260408",
                "DATREG": "20260409",
            },
        ]
        credits = [
            {
                "NUMAB": "B60053",
                "TYPE": "E",
                "PERIODE": "0001",
                "TYPABON": "15",
                "MONTTC": 20,
                "TIMBRE": 0,
                "DATSAISIE": "20260407",
                "DATREG": "",
            },
        ]
        with (
            patch.object(main, "MEM_FACTURES", invoices),
            patch.object(main, "MEM_AVOIRS", credits),
            patch.object(main, "MEM_ABONNES", [
                {"NUMAB": "B60051", "TYPABON": "15", "SECTEUR": "01"},
                {"NUMAB": "B60052", "TYPABON": "15", "SECTEUR": "01"},
                {"NUMAB": "B60053", "TYPABON": "15", "SECTEUR": "01"},
            ]),
            patch.object(main, "MEM_ABONMENTS", []),
            patch.object(main, "MEM_TABCODES", []),
            patch.object(main, "abonnes_by_numab", {
                "B60051": {"NUMAB": "B60051", "TYPABON": "15", "SECTEUR": "01"},
                "B60052": {"NUMAB": "B60052", "TYPABON": "15", "SECTEUR": "01"},
                "B60053": {"NUMAB": "B60053", "TYPABON": "15", "SECTEUR": "01"},
            }),
            patch.object(main, "abonments_by_numab", {}),
            patch.object(main, "factures_by_numab", {
                "B60051": [invoices[0]],
                "B60052": [invoices[1]],
            }),
            patch.object(main, "communes_by_code", {"01": {"LIBCOM": "Commune", "SECTEUR": "01"}}),
            patch.object(main, "classe_map", {}),
            patch.object(main, "_enforce_sector", return_value=None),
            patch.object(main, "_secteur_numabs_set", return_value=None),
            patch.object(main, "_commune_map_for_user_sectors", return_value={"01": "Commune"}),
            patch.object(main, "_abonne_codcom", return_value="01"),
            patch.object(main, "_abonne_in_centre", return_value=True),
            patch.object(main, "_abonne_sector_allowed", return_value=True),
            patch.object(main, "_creance_date_arrete", return_value="20260630"),
        ):
            result = main.get_creance(
                _user={"id": 1, "is_admin": True},
                start_date="20260401",
                end_date="20260630",
            )

        self.assertNotIn("error", result)
        self.assertEqual(result["total_ca_eau"], 150)
        self.assertEqual(result["total_ca_recouvre"], 100)
        self.assertEqual(result["total_creance_eau_period"], 50)

    def test_subscriber_creance_rows_include_water_and_service_ca(self):
        invoices = [
            {
                "NUMAB": "B60051",
                "TYPE": "E",
                "PERIODE": "0001",
                "TYPABON": "15",
                "MONTTC": 500,
                "TIMBRE": 0,
                "DATSAISIE": "20260105",
                "DATREG": "20260115",
            },
            {
                "NUMAB": "B60051",
                "TYPE": "E",
                "PERIODE": "0001",
                "TYPABON": "15",
                "MONTTC": 100,
                "TIMBRE": 0,
                "DATSAISIE": "20260120",
                "DATREG": "",
            },
            {
                "NUMAB": "B60051",
                "TYPE": "X",
                "PERIODE": "001",
                "TYPABON": "15",
                "MONTTC": 70,
                "TIMBRE": 0,
                "DATSAISIE": "20260125",
                "DATREG": "",
            },
        ]
        with (
            patch.object(main, "MEM_FACTURES", invoices),
            patch.object(main, "MEM_AVOIRS", []),
            patch.object(main, "abonnes_by_numab", {
                "B60051": {"RAISOC": "Subscriber", "TYPABON": "15"},
            }),
            patch.object(main, "tabcodes_by_code", {"T15": {"LIBELLE": "VENTE EN GROS"}}),
            patch.object(main, "communes_by_code", {"01": {"LIBCOM": "BERROUAGHIA"}}),
            patch.object(main, "classe_map", {}),
            patch.object(main, "_enforce_sector", return_value=None),
            patch.object(main, "_secteur_numabs_set", return_value=None),
            patch.object(main, "_abonne_codcom", return_value="01"),
        ):
            result = main.get_creance_subscribers(
                _user={"id": 1},
                start_date="20260101",
                end_date="20260131",
                column="creance",
            )

        self.assertNotIn("error", result)
        self.assertEqual(len(result["subscribers"]), 1)
        subscriber = result["subscribers"][0]
        self.assertEqual(subscriber["amount"], 170)
        self.assertEqual(subscriber["count"], 2)
        self.assertEqual(subscriber["ca_eau"], 600)
        self.assertEqual(subscriber["ca_prestation"], 70)


class InstitutionDebtFilterTests(unittest.TestCase):
    def test_empty_institution_link_is_not_loaded_as_a_debt(self):
        links = [
            {"NUMAB": "BC0120", "CODINSTIT": "", "UNITE": "", "RAISOC": "", "AGENT": ""},
            {"NUMAB": "BC0250", "CODINSTIT": "", "UNITE": "", "RAISOC": "", "AGENT": ""},
            {"NUMAB": "454646", "CODINSTIT": "", "UNITE": "", "RAISOC": "", "AGENT": ""},
            {"NUMAB": "BCVGFF", "CODINSTIT": "", "UNITE": "", "RAISOC": "", "AGENT": ""},
            {"NUMAB": "BJGHGH", "CODINSTIT": "", "UNITE": "", "RAISOC": "", "AGENT": ""},
            {"NUMAB": "VV", "CODINSTIT": "", "UNITE": "", "RAISOC": "", "AGENT": ""},
            {"NUMAB": "BC0121", "CODINSTIT": "I01", "UNITE": "01", "RAISOC": "Institution member", "AGENT": ""},
        ]
        invoices = [
            {"NUMAB": "BC0120", "DATREG": "", "DATFACT": "20260101", "PERIODE": "0001", "MONTTC": 100},
            {"NUMAB": "BC0121", "DATREG": "", "DATFACT": "20260101", "PERIODE": "0001", "MONTTC": 200},
        ]

        def resolve_institution(codinstit, unite=""):
            if codinstit == "I01":
                return {"LIBINSTIT": "Institution valide", "UNITE": "01", "ADR1": ""}
            return None

        with (
            patch.object(main, "is_db_ready", True),
            patch.object(main, "MEM_ABINSTIT", links),
            patch.object(main, "MEM_FACTURES", invoices),
            patch.object(main, "MEM_AVOIRS", []),
            patch.object(main, "abonnes_by_numab", {
                "BC0120": {"RAISOC": "Abonné sans institution", "TYPABON": "15"},
                "BC0121": {"RAISOC": "Abonné institutionnel", "TYPABON": "15"},
            }),
            patch.object(main, "abonments_by_numab", {}),
            patch.object(main, "resolve_instit_record", side_effect=resolve_institution),
            patch.object(main, "_enforce_sector", return_value=None),
            patch.object(main, "_secteur_numabs_set", return_value=None),
            patch.object(main, "_creance_date_arrete", return_value="20260131"),
            patch.object(main, "is_unpaid_creance", return_value=True),
            patch.object(main, "creance_monttc_delta", side_effect=lambda row, is_avoir=False: float(row.get("MONTTC") or 0)),
            patch.object(main, "resolve_typabon_label", return_value="Type 15"),
            patch.object(main, "resolve_etatcpt_label", return_value="En marche"),
            patch.object(main, "resolve_unite_label", return_value="Centre 01"),
            patch.object(main, "resolve_rue_adresse", return_value="Adresse test"),
        ):
            result = main.get_creances_institutions(_user={"id": 1})

        self.assertNotIn("error", result)
        numabs = [row["numab"] for row in result["rows"]]
        self.assertNotIn("BC0120", numabs)
        for numab in ("BC0250", "454646", "BCVGFF", "BJGHGH", "VV"):
            self.assertNotIn(numab, numabs)
        self.assertIn("BC0121", numabs)


if __name__ == "__main__":
    unittest.main()
