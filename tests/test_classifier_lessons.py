import unittest

from scripts.rebuild_database import classifier_lesson


class ClassifierLessonTests(unittest.TestCase):
    def setUp(self):
        self.kanji = {
            "口": {"book": 1, "chapter": 6, "lesson_order": 6},
            "通": {"book": 3, "chapter": 15, "lesson_order": 15},
        }

    def test_family_uses_kanji_lesson(self):
        self.assertEqual(classifier_lesson("AICreated Klasyfikator::Rodzina::口", self.kanji), (1, 6))

    def test_kana_in_family_does_not_change_kanji(self):
        self.assertEqual(classifier_lesson("Klasyfikator::Rodzina::通り", self.kanji), (3, 15))

    def test_unintroduced_or_kana_only_family_is_skipped(self):
        for tags in ("Klasyfikator::Rodzina::回", "Klasyfikator::Rodzina::時間", "Klasyfikator::Rodzina::セット", ""):
            self.assertIsNone(classifier_lesson(tags, self.kanji))

    def test_multiple_kanji_use_latest_lesson(self):
        self.assertEqual(classifier_lesson("Klasyfikator::Rodzina::口通", self.kanji), (3, 15))


if __name__ == "__main__":
    unittest.main()
