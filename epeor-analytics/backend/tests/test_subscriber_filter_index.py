import unittest
from unittest.mock import patch

from backend import main


class SubscriberFilterIndexTests(unittest.TestCase):
    def test_type_filter_scans_indexed_records_instead_of_all_subscribers(self):
        matching = {"NUMAB": "01001", "TYPABON": "", "NOM": "Match"}
        unrelated = {"NUMAB": "02001", "TYPABON": "10", "NOM": "Other"}

        class FullSubscriberScanForbidden(list):
            def __iter__(self):
                raise AssertionError("The full subscriber list should not be scanned")

        with (
            patch.object(main, "MEM_ABONNES", FullSubscriberScanForbidden([matching, unrelated])),
            patch.object(main, "abonnes_by_typabon", {"": [matching]}),
            patch.object(main, "tabcodes_by_code", {}),
            patch.object(main, "abonments_by_numab", {}),
            patch.object(main, "factures_by_numab", {}),
            patch.object(main, "rues_by_codrue", {}),
            patch.object(main, "_commune_codcoms_for_user_sectors", return_value=None),
            patch.object(main, "_abonne_codcom", return_value="02"),
            patch.object(main, "count_consecutive_etatcpt", return_value=0),
        ):
            results = main.get_subscribers(
                _user={"is_admin": True},
                typabon="__EMPTY__",
            )

        self.assertEqual([item["numab"] for item in results], ["01001"])


if __name__ == "__main__":
    unittest.main()
