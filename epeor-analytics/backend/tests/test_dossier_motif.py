import os
import tempfile
import unittest
from fastapi import HTTPException

from backend import main as main_module


class DossierMotifPersistenceTests(unittest.TestCase):
    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp_dir.cleanup)
        self.original_auth_db_path = main_module.AUTH_DB_PATH
        main_module.AUTH_DB_PATH = os.path.join(self.tmp_dir.name, "users.db")
        main_module._init_auth_db()

    def tearDown(self):
        main_module.AUTH_DB_PATH = self.original_auth_db_path

    def test_dossier_motif_is_persisted_and_retrieved(self):
        payload = main_module.DossierJuridiqueUpdate(
            statut_abonne="Suspendu",
            etape_recouvrement="Amiable",
            motif="Paiement non effectué",
        )

        result = main_module.update_dossier_juridique(
            "12345",
            payload,
            _user={"username": "test"},
        )

        self.assertEqual(result["success"], True)

        saved = main_module.get_dossier_juridique(
            "12345",
            _user={"username": "test"},
        )
        self.assertEqual(saved["motif"], "Paiement non effectué")

    def test_recovery_workflow_fields_are_persisted(self):
        payload = main_module.DossierJuridiqueUpdate(
            statut_abonne="Actif",
            etape_recouvrement="Amiable",
            volet_recouvrement="Résilié",
            dette_verifiee=True,
            priorite_recouvrement="Élevée",
            prochaine_action="Mise en demeure accélérée",
            prochaine_action_date="2026-12-20",
            derniere_action="Facture finale envoyée",
            historique_actions=[{"date": "2026-12-12", "action": "Facture finale envoyée"}],
        )

        result = main_module.update_dossier_juridique(
            "12346",
            payload,
            _user={"username": "test"},
        )
        saved = main_module.get_dossier_juridique(
            "12346",
            _user={"username": "test"},
        )

        self.assertTrue(result["success"])
        self.assertEqual(saved["volet_recouvrement"], "Résilié")
        self.assertEqual(saved["priorite_recouvrement"], "Élevée")
        self.assertEqual(saved["prochaine_action_date"], "2026-12-20")
        self.assertEqual(saved["historique_actions"][0]["action"], "Facture finale envoyée")

    def test_judicial_workflow_requires_verified_debt(self):
        payload = main_module.DossierJuridiqueUpdate(
            statut_abonne="Actif",
            etape_recouvrement="Judiciaire",
            transmis_cours=True,
        )

        with self.assertRaises(HTTPException) as ctx:
            main_module.update_dossier_juridique(
                "12347",
                payload,
                _user={"username": "test"},
            )

        self.assertEqual(ctx.exception.status_code, 422)


if __name__ == "__main__":
    unittest.main()
