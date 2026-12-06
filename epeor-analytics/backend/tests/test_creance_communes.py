import unittest

from backend import main


class CreanceCommuneTests(unittest.TestCase):
    def test_excludes_communes_without_invoices_in_period(self):
        communes = {
            "01": "Commune avec facture",
            "02": "BOUAICHOUNE",
        }

        result = main._commune_items_for_period_invoices(communes, {"01"})

        self.assertEqual(result, [("01", "Commune avec facture")])


if __name__ == "__main__":
    unittest.main()