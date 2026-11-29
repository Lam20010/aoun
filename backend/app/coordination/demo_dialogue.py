"""A small, offline Arabic/English scheduling vocabulary for the judging rehearsal."""
import re
import unicodedata

from .dialogue import TurnDecision


def interpret(text, previous=None):
    words = "".join(c for c in unicodedata.normalize("NFKD", text.casefold())
                    if not unicodedata.combining(c)).replace("ـ", "")
    words = " ".join(re.sub(r"[^\w\s]", " ", words).split())

    def mentions(*phrases):
        padded = " " + words + " "
        return any(" " + phrase + " " in padded for phrase in phrases)

    def decision(tool, barrier="none", evening=False, ride=False, step_free=False):
        return TurnDecision(tool=tool, barrier=barrier, evening=evening, ride=ride, step_free=step_free)

    if mentions("ممرضة", "ممرضه", "اكلم طبيب", "اتكلم مع طبيب", "اعراض", "nurse", "symptoms", "talk to a doctor"):
        return decision("offer_callback")
    if mentions("ما ابي الفحص", "ما ابي افحص", "لا تتصلون", "stop calling", "decline screening", "don't want screening", "don t want screening"):
        return decision("review_refusal")
    if mentions("وش الفحص", "وش هو الفحص", "ليش افحص", "what is screening", "why screen"):
        return decision("explain_screening")
    if mentions("صباح", "الصباح", "صباحي", "morning", "ما اقدر بعد الدوام", "ما يناسبني المساء",
                "not in the evening", "no evenings"):
        return decision("clarify")
    no_ride = mentions("ما ابي توصيل", "ما احتاج توصيل", "بدون توصيل",
                       "no ride", "without a ride", "don t need a ride")
    wants_ride = mentions("توصيل", "وتوصيل", "مواصلات", "يوصلني", "ride", "transport", "transportation")
    evening = mentions("بعد الدوام", "المساء", "مسائي", "بعد المغرب", "evening", "evenings", "after work")
    accessible = mentions("كرسي متحرك", "للكرسي المتحرك", "wheelchair", "step free")
    # Negated or unsupported restrictions require clarification before offering a slot.
    if not no_ride and mentions("ما ابي", "ما احتاج", "ما يناسبني", "لا احتاج", "don t", "cannot", "can t", "not"):
        return decision("clarify")
    scheduling = mentions("موعد", "احجز", "فحصي", "appointment", "visit", "book a screening")
    if not any((scheduling, wants_ride, evening, accessible)):
        return decision("clarify")
    prior = previous if previous and previous.tool == "search_slots" else None
    ride = False if no_ride else bool(wants_ride or (prior and prior.ride))
    evening = bool(evening or (prior and prior.evening))
    step_free = bool(accessible or (prior and prior.step_free))
    reason = "work_hours" if evening else "transport" if ride else "none"
    return decision("search_slots", reason, evening, ride, step_free)
