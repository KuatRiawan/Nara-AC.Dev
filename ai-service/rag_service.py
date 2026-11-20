import os
import re
import pandas as pd
from dotenv import load_dotenv
from google import genai
from google.genai import types

load_dotenv()

PRICELIST_PATH = "data/PRICELIST_INTERNAL_NARA_AC_SPLITWALL_CLEAN.csv"


class NaraPricelistRAG:
    """Layer 2 GenAI RAG: Menjawab pertanyaan tarif & layanan berdasarkan CSV Pricelist Resmi."""

    def __init__(self, csv_path: str = PRICELIST_PATH):
        self.csv_path = csv_path
        self.df = pd.read_csv(csv_path)
        self.full_catalog_text = self._format_rows(self.df)

        api_key = os.getenv("GEMINI_API_KEY")
        if not api_key:
            raise ValueError("GEMINI_API_KEY belum diatur di file .env")

        self.model_name = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
        self.fallback_models = [
            self.model_name,
            "gemini-3.5-flash-lite",
            "gemini-3.8-flash",
            "gemini-3.7-flash",
        ]
        # Hilangkan duplikat sambil mempertahankan urutan
        self.fallback_models = list(dict.fromkeys(self.fallback_models))
        self.client = genai.Client(api_key=api_key)

    @staticmethod
    def _format_rows(df_subset: pd.DataFrame) -> str:
        lines = []
        for (pk, tempat), group in df_subset.groupby(["UKURAN AC", "TEMPAT"], sort=False):
            lines.append(f"[{pk} | {tempat}]")
            for _, r in group.iterrows():
                harga_fmt = f"Rp {int(r['HARGA']):,}".replace(",", ".")
                lines.append(f"- {r['JENIS']}: {harga_fmt}")
            lines.append("")
        return "\n".join(lines).strip()

    def retrieve_context(self, query: str, top_k: int = 20) -> tuple[str, int]:
        """Retriever berbasis keyword matching + normalisasi slang untuk menyaring baris CSV relevan."""
        q_clean = re.sub(r"[^a-z0-9\s,.]", " ", query.lower())

        # Sinonim ringan agar kata pelanggan cocok dengan istilah di CSV
        synonyms = {
            "standar": "biasa",
            "standard": "biasa",
            "besar": "overhoul",
            "overhaul": "overhoul",
            "sabun": "foam",
            "bocor": "kebocoran",
            "isi": "ulang",
            "cek": "pengecekan",
            "kantor": "kantor/perusahaan",
            "apart": "apartemen",
            "apt": "apartemen",
        }
        tokens = []
        for w in q_clean.split():
            if len(w) >= 2:
                tokens.append(w)
                if w in synonyms:
                    tokens.append(synonyms[w])

        # Deteksi sinyal ukuran PK secara eksplisit
        pk_hint = None
        if re.search(r"\b(0[,.]5|0[,.]75|1)\s*pk\b", q_clean):
            pk_hint = "0,5PK-1PK"
        elif re.search(r"\b(1[,.]5|2)\s*pk\b", q_clean):
            pk_hint = "1,5PK-2PK"

        def score_row(row) -> int:
            combined = f"{row['UKURAN AC']} {row['TEMPAT']} {row['JENIS']}".lower()
            score = sum(2 if tok in row["JENIS"].lower() else 1 for tok in set(tokens) if tok in combined)
            if pk_hint and (row["UKURAN AC"] == pk_hint or row["UKURAN AC"] == "SEMUA UKURAN"):
                score += 2
            return score

        scored = self.df.copy()
        scored["_score"] = scored.apply(score_row, axis=1)
        matched = scored[scored["_score"] > 0].sort_values(by="_score", ascending=False).head(top_k)

        # Jika pertanyaan terlalu umum (misal "minta daftar harga"), kirim katalog lengkap
        if len(matched) < 3:
            return self.full_catalog_text, len(self.df)

        return self._format_rows(matched.drop(columns=["_score"])), len(matched)

    def answer_query(self, user_message: str) -> dict:
        """Menghasilkan jawaban ramah berbasis konteks CSV pricelist menggunakan Gemini API."""
        context_text, retrieved_count = self.retrieve_context(user_message)

        system_instruction = (
            "Kamu adalah asisten customer service resmi NARA AC yang ramah, solutif, dan informatif.\n"
            "PANDUAN MENJAWAB:\n"
            "1. Jawab HANYA berdasarkan DATA TARIF RESMI NARA AC yang diberikan.\n"
            "2. Jangan pernah mengarang angka tarif di luar data resmi.\n"
            "3. Jika pelanggan bertanya umum seputar tarif (misal: 'harga berapa aja?'), "
            "berikan ringkasan paket utama yang ada di data (seperti Cuci Biasa, Cuci Foam/Sabun, Cuci Semi Overhaul, Cuci Overhaul Total, Tambah/Isi Freon) "
            "beserta kisaran biayanya, lalu tanyakan ukuran PK AC dan tipe lokasinya (Rumah/Apartemen/Kantor) untuk estimasi pastinya.\n"
            "4. Jika pelanggan bertanya lanjutan seperti 'selain itu apa?' atau 'ada layanan apa lagi?', "
            "jelaskan kategori layanan lain di data (seperti Tambah Freon R32/R410A/R22, Pengecekan Kebocoran, Penggantian Sparepart Kapasitor/Kelistrikan, dan Bongkar Pasang AC).\n"
            "5. Gunakan format mata uang 'Rp' dengan titik pemisah ribuan (contoh: Rp 75.000).\n"
            "6. Gunakan bahasa Indonesia yang ramah, sopan, dan format rapi menggunakan bullet points agar nyaman dibaca pelanggan."
        )

        prompt = (
            f"DATA TARIF RESMI NARA AC (HASIL RETRIEVAL):\n"
            f"{context_text}\n\n"
            f"PERTANYAAN PELANGGAN:\n"
            f"{user_message}"
        )

        last_err = None
        for candidate_model in self.fallback_models:
            try:
                response = self.client.models.generate_content(
                    model=candidate_model,
                    contents=prompt,
                    config=types.GenerateContentConfig(
                        system_instruction=system_instruction,
                        temperature=0.2,
                        max_output_tokens=450,
                    ),
                )
                if response and response.text:
                    return {
                        "reply": response.text.strip(),
                        "retrieved_items_count": retrieved_count,
                        "source_document": os.path.basename(self.csv_path),
                        "model_used": candidate_model,
                    }
            except Exception as err:
                last_err = err
                print(f"[rag_service] Warning: Model '{candidate_model}' gagal ({err}). Mencoba model cadangan...")

        # Graceful fallback jika seluruh model Google sedang sibuk / offline
        print(f"[rag_service] Error: Semua model cadangan gagal. Penyebab: {last_err}")
        fallback_msg = (
            "Saat ini layanan chatbot tarif kami sedang padat permintaan dari server pusat. "
            f"Berdasarkan katalog resmi kami ({os.path.basename(self.csv_path)}):\n"
            f"{context_text[:300]}...\n\n"
            "Untuk konfirmasi tarif langsung, Anda dapat menghubungi admin NARA AC via WhatsApp."
        )
        return {
            "reply": fallback_msg,
            "retrieved_items_count": retrieved_count,
            "source_document": os.path.basename(self.csv_path),
            "model_used": "fallback_local",
        }


if __name__ == "__main__":
    rag = NaraPricelistRAG()
    test_queries = [
        "min brp harga cuci biasa sama tambah freon r32 buat ac rumah 1 pk?",
        "kalau mau ganti kapasitor dan cek kebocoran freon berat kena biaya berapa kak?",
        "bedanya harga cuci overhaul untuk apartemen 2 pk sama rumah 2 pk berapa ya?",
    ]

    for i, q in enumerate(test_queries, 1):
        print("=" * 65)
        print(f"Q{i}: {q}")
        res = rag.answer_query(q)
        print(f"[Retrieved: {res['retrieved_items_count']} baris dari {res['source_document']}]")
        print(f"A{i}:\n{res['reply']}\n")