import unittest

from fastapi import HTTPException

from backend import main


class CreanceProgressTests(unittest.TestCase):
    def tearDown(self):
        with main._creance_progress_lock:
            main._creance_progress_states.clear()

    def test_progress_updates_follow_calculation_steps_and_never_go_back(self):
        progress_id = main._create_creance_progress(42)

        main._update_creance_progress(progress_id, 42, 2, 67)
        main._update_creance_progress(progress_id, 42, 1, 100)

        state = main.get_creance_progress(progress_id, _user={"id": 42})
        self.assertEqual(state["step_index"], 2)
        self.assertEqual(state["progress"], 67)
        self.assertEqual(state["status"], "running")

    def test_progress_is_only_visible_to_its_owner(self):
        progress_id = main._create_creance_progress(42)

        with self.assertRaises(HTTPException) as error:
            main.get_creance_progress(progress_id, _user={"id": 99})

        self.assertEqual(error.exception.status_code, 404)

    def test_loop_progress_uses_processed_records(self):
        progress_id = main._create_creance_progress(42)

        main._report_creance_loop_progress(progress_id, 42, 0, 50, 100)

        state = main.get_creance_progress(progress_id, _user={"id": 42})
        self.assertEqual(state["progress"], 50)
        self.assertEqual(state["processed"], 50)
        self.assertEqual(state["total"], 100)


if __name__ == "__main__":
    unittest.main()
