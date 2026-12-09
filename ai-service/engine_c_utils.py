# -*- coding: utf-8 -*-
"""
Utilitas Engine C (Customer Segmentation, RFM + K-Means).

Modul ini wajib ada di folder yang sama dengan customer_segmentation_model.pkl
saat model di-load (kelas diserialisasi sebagai engine_c_utils.RFMPreprocessor).
"""
import numpy as np
import pandas as pd
from sklearn.base import BaseEstimator, TransformerMixin


class RFMPreprocessor(BaseEstimator, TransformerMixin):
    """Preprocessor RFM untuk clustering K-Means.

    Tahapan per fitur:
    1. log1p pada kolom bernilai besar & skewed (mis. monetary_total_kotor)
       agar skala antar-fitur lebih seimbang.
    2. Imputasi median yang DIPELAJARI SAAT FIT (anti data leakage) untuk kolom
       yang punya NaN terstruktur, mis. `rata_rata_jeda_order_hari` bernilai NaN
       bagi pelanggan yang belum pernah repeat order.

    Input: DataFrame dengan nama kolom fitur. Output: ndarray siap diskalakan.
    """

    def __init__(self, log_cols: list[str] | None = None, impute_cols: list[str] | None = None):
        self.log_cols = log_cols or []
        self.impute_cols = impute_cols or []
        self.impute_medians_: dict[str, float] = {}

    def fit(self, X: pd.DataFrame, y=None):
        X = pd.DataFrame(X, columns=self._colnames(X))
        for c in self.impute_cols:
            self.impute_medians_[c] = float(X[c].median())
        return self

    def transform(self, X: pd.DataFrame) -> np.ndarray:
        X_out = pd.DataFrame(X, columns=self._colnames(X)).copy()
        for c in self.log_cols:
            X_out[c] = np.log1p(X_out[c].clip(lower=0))
        for c, med in self.impute_medians_.items():
            X_out[c] = X_out[c].fillna(med)
        return X_out.to_numpy(dtype=float)

    @staticmethod
    def _colnames(X):
        if isinstance(X, pd.DataFrame):
            return list(X.columns)
        # ndarray (mis. saat transform centroid dari KMeans)
        return getattr(X, "columns", None) or [f"f{i}" for i in range(np.asarray(X).shape[1])]
