import re
from sklearn.base import BaseEstimator, TransformerMixin

SLANG_DICT = {
    "sy": "saya", "sya": "saya", "aq": "saya", "aku": "saya",
    "ga": "tidak", "gak": "tidak", "gk": "tidak", "tdk": "tidak", "enggak": "tidak", "ngga": "tidak", "nggak": "tidak",
    "krg": "kurang", "krng": "kurang",
    "dngn": "dingin", "dinginn": "dingin",
    "bsk": "besok", "bsok": "besok",
    "bkg": "booking", "boking": "booking", "book": "booking",
    "tlg": "tolong", "tlng": "tolong",
    "brp": "berapa", "brpa": "berapa", "brpan": "berapa",
    "udh": "sudah", "sdh": "sudah", "dah": "sudah", "udah": "sudah",
    "blm": "belum", "blum": "belum", "belom": "belum", "blon": "belum",
    "bsa": "bisa", "bs": "bisa",
    "utk": "untuk", "bt": "untuk", "buat": "untuk",
    "yg": "yang", "yng": "yang",
    "gmn": "bagaimana", "gmna": "bagaimana", "gimana": "bagaimana",
    "dgn": "dengan", "dg": "dengan", "sm": "sama",
    "hrg": "harga", "hrga": "harga",
    "service": "servis", "srvs": "servis", "serpis": "servis",
    "tknsi": "teknisi", "tukang": "teknisi", "tukangnya": "teknisi", "teknisinya": "teknisi", "orangnya": "teknisi",
    "acnya": "ac", "kmr": "kamar", "kmar": "kamar",
    "skrg": "sekarang", "skg": "sekarang",
    "kmrn": "kemarin", "kmarin": "kemarin",
    "apkh": "apakah",
    "klo": "kalau", "kl": "kalau", "kalo": "kalau",
    "komplen": "komplain", "complain": "komplain",
    "grnsi": "garansi",
    "jdwl": "jadwal",
    "ttp": "tetap", "tetep": "tetap",
    "msh": "masih", "msih": "masih",
    "smpe": "sampai", "sampe": "sampai", "smp": "sampai", "nyampe": "sampai",
    "otw": "berangkat", "abis": "habis", "jd": "jadi", "hrs": "harus",
    "krn": "karena", "krna": "karena",
    "ny": "nya", "jg": "juga", "aja": "saja", "bgt": "banget"
}

def clean_chat_text(text: str) -> str:
    """Pipeline berlapis: Case Folding -> Konteks Ambigu -> Cleansing -> Normalisasi Slang."""
    if not isinstance(text, str):
        return ""
    text = text.lower().strip()
    text = re.sub(r'\bord[-\s]?\d+\b', ' kodeorder ', text)
    text = re.sub(r'[^a-z\s]', ' ', text)
    text = re.sub(r'\s+', ' ', text).strip()
    text = re.sub(r'\b(tidak|ga|gak|gk|tdk|enggak|kurang|krg|krng)\s+dgn\b', r'\1 dingin', text)
    tokens = text.split()
    normalized_tokens = [SLANG_DICT.get(tok, tok) for tok in tokens]
    return " ".join(normalized_tokens)


class ChatTextNormalizer(BaseEstimator, TransformerMixin):
    def fit(self, X, y=None):
        return self

    def transform(self, X):
        return [clean_chat_text(text) for text in X]
