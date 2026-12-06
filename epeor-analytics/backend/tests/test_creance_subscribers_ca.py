import unittest
from unittest.mock import patch

from backend import main


class CreanceSubscribersCATests(unittest.TestCase):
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


if __name__ == "__main__":
    unittest.main()
