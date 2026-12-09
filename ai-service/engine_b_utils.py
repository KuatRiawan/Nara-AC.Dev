import numpy as np
import pandas as pd
from sklearn.base import BaseEstimator, TransformerMixin

class ACFeatureEngineer(BaseEstimator, TransformerMixin):
    """Menambahkan fitur turunan rasio_usia_pk = usia_ac_tahun / kapasitas_pk."""
    def fit(self, X, y=None):
        return self

    def transform(self, X):
        X_out = X.copy()
        # Proteksi pembagian nol/negatif agar aman saat inferensi di FastAPI
        pk_safe = np.where(X_out['kapasitas_pk'] <= 0, 0.5, X_out['kapasitas_pk'])
        X_out['rasio_usia_pk'] = X_out['usia_ac_tahun'] / pk_safe
        return X_out
