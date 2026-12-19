// components/indeks-monsun/MonsoonScientificGuide.tsx
"use client";

import React from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  BookOpen,
  ArrowRightLeft,
  CheckCircle2,
  Wind,
  Compass,
  Activity,
  ShieldAlert,
  Globe,
  CloudRain,
  Waves,
  ArrowDown,
  Navigation,
  Snowflake,
  ArrowLeftRight,
} from "lucide-react";

interface GuidePolarity {
  tag: string;
  title: string;
  badge: string;
  badgeColor: string;
  points: string[];
}

interface GuideItem {
  id: string;
  number: string;
  name: string;
  author: string;
  formula: string;
  icon: React.ComponentType<{ className?: string }>;
  badgeText: string;
  positiveState: GuidePolarity;
  negativeState: GuidePolarity;
}

export const MonsoonScientificGuide: React.FC = () => {
  const guideItems: GuideItem[] = [
    {
      id: "ausmi",
      number: "1",
      name: "AUSMI (Australian–Indonesian Monsoon Index)",
      author: "Kajikawa et al. (2010)",
      formula: "Rata-rata spasial U850 pada 5°S–15°S, 110°E–130°E (selatan Jawa–Bali–Nusa Tenggara–Laut Timor)",
      icon: Wind,
      badgeText: "Belahan Bumi Selatan",
      positiveState: {
        tag: "Fase Positif (+)",
        title: "Saat U850 > +2.0 m/s (Aliran Angin Baratan Aktif Kuat)",
        badge: "Baratan Aktif",
        badgeColor:
          "bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800 font-bold",
        points: [
          "Massa udara basah dari Samudra Hindia dan Asia ditarik kuat melintasi Laut Jawa dan kepulauan Nusa Tenggara.",
          "Menandai Puncak Musim Hujan di Jawa, Bali, NTB, dan NTT pada periode Desember–Februari (DJF).",
          "Meningkatkan risiko bencana hidrometeorologi basah (banjir, tanah longsor) dan gelombang tinggi di perairan selatan Indonesia.",
        ],
      },
      negativeState: {
        tag: "Fase Negatif (-)",
        title: "Saat U850 < -2.0 m/s (Aliran Angin Pasat Timuran)",
        badge: "Timuran Aktif",
        badgeColor:
          "bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-800 font-bold",
        points: [
          "Aliran berganti menjadi angin pasat timuran dari daratan benua Australia yang lebih kering dan sejuk.",
          "Memicu Musim Kemarau di Jawa hingga Nusa Tenggara pada periode Juni–September (JJA).",
          "Pertumbuhan awan hujan tertekan, kelembapan menurun, dan suhu malam di Jawa–Bali terasa lebih dingin (bediding).",
        ],
      },
    },
    {
      id: "wnpmi",
      number: "2",
      name: "WNPMI (Western North Pacific Monsoon Index)",
      author: "Wang & Fan (1999) / Wang et al. (2001)",
      formula: "U850 (5°N–15°N, 100°E–130°E) dikurangi U850 (20°N–30°N, 110°E–140°E)",
      icon: Compass,
      badgeText: "Pasifik Barat Laut & Filipina",
      positiveState: {
        tag: "Fase Positif (+)",
        title: "Saat Nilai > +2.0 m/s (Palung Monsun Pasifik Barat Aktif)",
        badge: "Positif",
        badgeColor:
          "bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800 font-bold",
        points: [
          "Sirkulasi siklonik skala sinoptik terbentuk di Laut Filipina dan Pasifik Barat Laut (puncak Juli–September).",
          "Gradien tekanan menarik aliran udara lintas ekuator dari selatan ke utara sehingga memperkuat angin timuran kering di Indonesia selatan.",
          "Sering bersamaan dengan aktivitas bibit siklon tropis di utara Filipina yang berdampak pada angin kencang di Sulawesi Utara dan Maluku Utara.",
        ],
      },
      negativeState: {
        tag: "Fase Negatif (-)",
        title: "Saat Nilai < -2.0 m/s (Palung Melemah / Antisiklonik)",
        badge: "Negatif",
        badgeColor:
          "bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-800 font-bold",
        points: [
          "Palung monsun Pasifik Barat Laut melemah atau tergantikan sirkulasi antisiklonik.",
          "Tarikan massa udara ke utara mereda sehingga zona konvergensi ITCZ/DKAT lebih leluasa bergeser kembali ke selatan.",
        ],
      },
    },
    {
      id: "scsmi",
      number: "3",
      name: "SCSMI (South China Sea Monsoon Index)",
      author: "Wang et al. (2004)",
      formula: "Rata-rata spasial U850 pada 5°N–15°N, 110°E–120°E (Laut Cina Selatan)",
      icon: Activity,
      badgeText: "Laut Cina Selatan",
      positiveState: {
        tag: "Fase Positif (+)",
        title: "Saat U850 > +2.0 m/s (Aliran Baratan Laut Cina Selatan)",
        badge: "Baratan",
        badgeColor:
          "bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800 font-bold",
        points: [
          "Pembalikan arah angin dari timuran menjadi baratan di Laut Cina Selatan menandai onset Monsun Musim Panas Asia Tenggara (sekitar pertengahan Mei).",
          "Pasokan uap air meningkat di Natuna, Selat Karimata, dan Kalimantan Barat.",
        ],
      },
      negativeState: {
        tag: "Fase Negatif (-)",
        title: "Saat U850 < -2.0 m/s (Aliran Timuran Laut Cina Selatan)",
        badge: "Timuran",
        badgeColor:
          "bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-800 font-bold",
        points: [
          "Didominasi aliran angin timuran dari subtropis Pasifik pada musim dingin Belahan Bumi Utara atau fase pra-onset.",
          "Menjadi latar belakang aliran saat periode seruakan dingin Asia (Nov–Mar).",
        ],
      },
    },
    {
      id: "csi",
      number: "4",
      name: "CSI (Cold Surge Index — Laut Cina Selatan)",
      author: "Chang et al. (2005) / Konvensi Operasional Monsun",
      formula: "Rata-rata spasial angin meridional V925 pada 10°N–15°N, 110°E–115°E",
      icon: ShieldAlert,
      badgeText: "Seruakan Dingin SCS",
      positiveState: {
        tag: "Seruakan Aktif (V ≤ -8)",
        title: "Saat V925 ≤ -8.0 m/s (Seruakan Dingin Siberia Aktif di LCS)",
        badge: "Seruakan Aktif",
        badgeColor:
          "bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300 border-rose-500 font-bold animate-pulse",
        points: [
          "Penguatan sel tekanan tinggi Siberia mendorong massa udara utara berkecepatan tinggi menyusuri Laut Cina Selatan.",
          "Meningkatkan potensi pertumbuhan awan konvektif di Natuna, Kepulauan Riau, Bangka Belitung, dan pesisir barat Kalimantan.",
          "Perlu dipantau berpasangan dengan CENS untuk memastikan apakah seruakan berhasil menembus ekuator ke Laut Jawa.",
        ],
      },
      negativeState: {
        tag: "Aliran Normal (V > -5)",
        title: "Saat V925 > -5.0 m/s (Aliran Meridional Tenang)",
        badge: "Tenang",
        badgeColor:
          "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-700",
        points: [
          "Tidak terdapat dorongan angin utara kuat dari daratan Asia di sektor Laut Cina Selatan.",
          "Risiko hujan ekstrem skala luas yang dipicu seruakan dingin berada pada level rendah.",
        ],
      },
    },
    {
      id: "cens",
      number: "5",
      name: "CENS (Cross-Equatorial Northerly Surge)",
      author: "Hattori et al. (2011)",
      formula: "Rata-rata spasial angin meridional V925 pada 5°S–0°, 105°E–115°E (Selat Karimata–Laut Jawa)",
      icon: ArrowDown,
      badgeText: "Seruakan Lintas Ekuator",
      positiveState: {
        tag: "CENS Aktif (V ≤ -5)",
        title: "Saat V925 ≤ -5.0 m/s (Seruakan Utara Menembus Ekuator ke Laut Jawa)",
        badge: "CENS Aktif",
        badgeColor:
          "bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300 border-rose-500 font-bold animate-pulse",
        points: [
          "Konfirmasi langsung bahwa seruakan dingin dari Laut Cina Selatan berhasil menyeberangi garis khatulistiwa menuju Laut Jawa.",
          "Memicu konvergensi kuat dan hujan persisten berintensitas lebat di Sumatra bagian selatan, Jabodetabek, Pantura Jawa, hingga Kalimantan Selatan.",
          "Salah satu indikator paling krusial untuk kewaspadaan banjir besar di Pulau Jawa pada periode Desember–Februari.",
        ],
      },
      negativeState: {
        tag: "Aliran Normal (V > -3)",
        title: "Saat V925 > -3.0 m/s (Tidak Ada Penetrasi Lintas Ekuator)",
        badge: "Tenang",
        badgeColor:
          "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-700",
        points: [
          "Aliran utara tertahan di utara ekuator atau tidak cukup kuat untuk memicu konvergensi masif di Laut Jawa.",
          "Dinamika hujan di Jawa lebih didominasi aliran Muson Barat (AUSMI) dan konveksi lokal.",
        ],
      },
    },
    {
      id: "wyi",
      number: "6",
      name: "WYI (Webster–Yang Monsoon Index)",
      author: "Webster & Yang (1992)",
      formula: "Geser angin vertikal zonal U850 − U200 pada 0°–20°N, 40°E–110°E",
      icon: Globe,
      badgeText: "Sirkulasi Makro Asia",
      positiveState: {
        tag: "Fase Positif (+)",
        title: "Saat U850 − U200 > +5.0 m/s (Sirkulasi Monsun Asia Kuat)",
        badge: "Positif",
        badgeColor:
          "bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800 font-bold",
        points: [
          "Kontras pemanasan termal antara benua Asia dan Samudra Hindia tropis sangat kuat.",
          "Menunjukkan monsun musim panas Asia skala benua berjalan intensif dengan baratan kuat di 850 hPa dan jet timuran tropis (TEJ) di 200 hPa.",
        ],
      },
      negativeState: {
        tag: "Fase Negatif (-)",
        title: "Saat U850 − U200 < -2.0 m/s (Sirkulasi Musim Panas Lemah/Berbalik)",
        badge: "Negatif",
        badgeColor:
          "bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-800 font-bold",
        points: [
          "Gradien termal Asia–Hindia melemah atau berbalik pada periode musim dingin Belahan Bumi Utara.",
          "Sirkulasi monsun Asia selatan berada pada fase non-aktif atau transisi.",
        ],
      },
    },
    {
      id: "sasmi",
      number: "7",
      name: "SASMI (South Asian Summer Monsoon Index)",
      author: "Goswami et al. (1999)",
      formula: "Geser angin vertikal meridional V850 − V200 pada 10°N–30°N, 70°E–110°E",
      icon: CloudRain,
      badgeText: "Teluk Benggala & India",
      positiveState: {
        tag: "Fase Positif (+)",
        title: "Saat V850 − V200 > +2.0 m/s (Sirkulasi Hadley Regional Aktif)",
        badge: "Positif",
        badgeColor:
          "bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800 font-bold",
        points: [
          "Pelepasan panas laten dan sirkulasi meridional lokal sangat aktif di Teluk Benggala hingga daratan India.",
          "Berpengaruh pada suplai uap air dan dinamika konveksi di Aceh, Sumatra Utara, dan Selat Malaka.",
        ],
      },
      negativeState: {
        tag: "Fase Negatif (-)",
        title: "Saat V850 − V200 < -2.0 m/s (Sirkulasi Meridional Melemah/Berbalik)",
        badge: "Negatif",
        badgeColor:
          "bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-800 font-bold",
        points: [
          "Konveksi monsun musim panas di Teluk Benggala tertekan atau sedang berada pada rezim musim dingin BBU.",
        ],
      },
    },
    {
      id: "easmi",
      number: "8",
      name: "EASMI (East Asian Summer Monsoon Index)",
      author: "Zhang et al. (2003)",
      formula: "Shear horizontal U850 (10°N–20°N, 100°E–150°E) dikurangi U850 (25°N–35°N, 100°E–150°E)",
      icon: Waves,
      badgeText: "Asia Timur & Front Meiyu–Baiu",
      positiveState: {
        tag: "Fase Positif (+)",
        title: "Saat Shear U850 > +2.0 m/s (Monsun Musim Panas Asia Timur Aktif)",
        badge: "Positif",
        badgeColor:
          "bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800 font-bold",
        points: [
          "Kontras angin zonal antara tropis Pasifik Barat dan subtropis Asia Timur menguat.",
          "Berkaitan dengan penguatan palung monsun subtropis dan aktivitas front hujan Meiyu–Baiu di Tiongkok timur hingga Jepang.",
        ],
      },
      negativeState: {
        tag: "Fase Negatif (-)",
        title: "Saat Shear U850 < -2.0 m/s (Monsun Musim Panas Melemah)",
        badge: "Negatif",
        badgeColor:
          "bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-800 font-bold",
        points: [
          "Sirkulasi monsun musim panas Asia Timur melemah atau digantikan rezim musim dingin subtropis.",
        ],
      },
    },
    {
      id: "imi",
      number: "9",
      name: "IMI (Indian Monsoon Index)",
      author: "Wang & Fan (1999)",
      formula: "U850 (5°N–15°N, 40°E–80°E) dikurangi U850 (20°N–30°N, 70°E–90°E)",
      icon: Navigation,
      badgeText: "Samudra Hindia & Laut Arab",
      positiveState: {
        tag: "Fase Positif (+)",
        title: "Saat Shear U850 > +2.0 m/s (Jet Baratan Laut Arab Kuat)",
        badge: "Positif",
        badgeColor:
          "bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800 font-bold",
        points: [
          "Pasangan resmi WNPMI untuk memantau kekuatan Somali Jet dan aliran baratan Laut Arab saat musim panas BBU (Mei–September).",
          "Memperkuat tarikan massa udara lintas ekuator di Samudra Hindia yang turut menopang kondisi kering musim kemarau di Indonesia selatan.",
        ],
      },
      negativeState: {
        tag: "Fase Negatif (-)",
        title: "Saat Shear U850 < -2.0 m/s (Monsun India Non-Aktif)",
        badge: "Negatif",
        badgeColor:
          "bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-800 font-bold",
        points: [
          "Jet baratan Laut Arab melemah atau berbalik menjadi timuran pada periode musim dingin BBU (Nov–Mar).",
        ],
      },
    },
    {
      id: "eawmi",
      number: "10",
      name: "EAWMI (East Asian Winter Monsoon Index)",
      author: "Jhun & Lee (2004)",
      formula: "U300 (27.5°N–37.5°N, 110°E–170°E) dikurangi U300 (50°N–60°N, 80°E–140°E)",
      icon: Snowflake,
      badgeText: "Monsun Dingin Asia Timur",
      positiveState: {
        tag: "Monsun Dingin Kuat (> +25)",
        title: "Saat Shear U300 > +25.0 m/s (Jet Subtropis Asia Timur Sangat Kuat)",
        badge: "Monsun Dingin Kuat",
        badgeColor:
          "bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border-sky-300 dark:border-sky-800 font-bold",
        points: [
          "Menandakan intensifikasi East Asian Jet Stream di lapisan 300 hPa yang erat kaitannya dengan penguatan Siberia High (Nov–Mar).",
          "Berperan sebagai sinyal hulu meningkatnya frekuensi episode seruakan dingin (CSI) dan potensi penetrasi lintas ekuator (CENS) ke Indonesia.",
        ],
      },
      negativeState: {
        tag: "Monsun Dingin Lemah (≤ +10)",
        title: "Saat Shear U300 ≤ +10.0 m/s (Jet Subtropis Lemah / Musim Panas BBU)",
        badge: "Lemah",
        badgeColor:
          "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-700",
        points: [
          "Dorongan sirkulasi musim dingin lintang menengah Asia Timur melemah sehingga peluang seruakan dingin dari utara rendah.",
        ],
      },
    },
    {
      id: "wci",
      number: "11",
      name: "WCI (Walker Circulation Wind Shear Proxy)",
      author: "Proksi Angin Zonal Sirkulasi Walker Pasifik Ekuator",
      formula: "U200 − U850 pada 5°S–5°N, 150°E–170°W (Pasifik Ekuator Barat–Tengah)",
      icon: ArrowLeftRight,
      badgeText: "Sirkulasi Walker Pasifik",
      positiveState: {
        tag: "Walker Kuat (> +8)",
        title: "Saat U200 − U850 > +8.0 m/s (Angin Pasat Timuran & Sirkulasi Walker Mantap)",
        badge: "Walker Kuat",
        badgeColor:
          "bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800 font-bold",
        points: [
          "Angin pasat timuran lapisan bawah (U850 negatif) berpasangan dengan aliran balik baratan di lapisan atas (U200 positif).",
          "Mendorong akumulasi massa udara hangat dan konveksi di Benua Maritim Indonesia (sering selaras dengan kondisi netral-basah hingga La Niña).",
        ],
      },
      negativeState: {
        tag: "Walker Melemah (< -2)",
        title: "Saat U200 − U850 < -2.0 m/s (Pelemahan / Pembalikan Sirkulasi Walker)",
        badge: "Walker Melemah",
        badgeColor:
          "bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-800 font-bold",
        points: [
          "Angin pasat di Pasifik Barat–Tengah melemah atau berbalik menjadi baratan (westerly wind burst).",
          "Pusat konveksi bergeser ke timur menjauhi Indonesia (sering teramati pada episode El Niño atau fase supresi konveksi di Indonesia).",
        ],
      },
    },
  ];

  return (
    <Card className="border-none shadow-sm dark:bg-slate-900 bg-white rounded-2xl">
      <CardHeader className="pb-4 border-b dark:border-slate-800">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <CardTitle className="text-lg font-extrabold tracking-tight text-slate-900 dark:text-slate-100 flex items-center gap-2.5">
              <BookOpen className="h-5 w-5 text-teal-500" /> Panduan &amp; Penjelasan Ilmiah 11 Indeks Monsun &amp; Sirkulasi Regional
            </CardTitle>
            <CardDescription className="text-xs text-slate-500 dark:text-slate-400 mt-1 font-normal leading-relaxed">
              Referensi formula koordinat multi-titik, mekanisme atmosfer regional, dan implikasinya terhadap dinamika curah hujan Indonesia
            </CardDescription>
          </div>
          <Badge
            variant="outline"
            className="text-xs font-semibold text-teal-700 dark:text-teal-300 border-teal-300 dark:border-teal-800/80 bg-teal-50/50 dark:bg-teal-950/40 self-start sm:self-auto py-1 px-3 rounded-full"
          >
            <ArrowRightLeft className="h-3 w-3 mr-1.5 text-teal-500" /> Dual Polaritas (Fase Aktif vs Pasif)
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="pt-6 space-y-6">
        {guideItems.map((item) => {
          const Icon = item.icon;
          return (
            <div
              key={item.id}
              className="p-5 sm:p-6 rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 space-y-4 hover:border-teal-300 dark:hover:border-teal-800/80 transition duration-200"
            >
              {/* Header Title Bar per Indeks */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b dark:border-slate-800">
                <div className="flex items-start sm:items-center gap-3">
                  <div className="p-2.5 rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-600 dark:text-teal-400 shrink-0">
                    <Icon className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h4 className="text-base font-extrabold tracking-tight text-slate-900 dark:text-slate-100">
                        {item.name}
                      </h4>
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-teal-100/70 dark:bg-teal-950 text-teal-700 dark:text-teal-300 font-bold border border-teal-200/60 dark:border-teal-800/60">
                        #{item.number}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mt-1 font-normal">
                      <span>
                        Rujukan: <strong className="font-semibold text-slate-700 dark:text-slate-300">{item.author}</strong>
                      </span>
                      <span className="text-slate-300 dark:text-slate-600">•</span>
                      <span>
                        Formula:{" "}
                        <code className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                          {item.formula}
                        </code>
                      </span>
                    </div>
                  </div>
                </div>
                <Badge className="text-[11px] font-semibold bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300 self-start sm:self-auto shrink-0 py-0.5 px-2.5 rounded-full">
                  {item.badgeText}
                </Badge>
              </div>

              {/* Susunan Polaritas */}
              <div className="space-y-3">
                <div className="p-4 rounded-xl border border-teal-200 dark:border-teal-900/60 bg-teal-50/40 dark:bg-teal-950/20 space-y-2.5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <span className="text-xs font-bold text-teal-950 dark:text-teal-100 flex items-center gap-2 flex-wrap">
                      <span className="px-2 py-0.5 bg-emerald-600 text-white rounded text-[10px] font-bold tracking-wider uppercase shadow-xs">
                        {item.positiveState.tag}
                      </span>
                      <CheckCircle2 className="h-4 w-4 text-teal-600 dark:text-teal-400 shrink-0" />
                      <span>{item.positiveState.title}</span>
                    </span>
                    <Badge
                      variant="outline"
                      className={`text-[10px] font-semibold self-start sm:self-auto shrink-0 px-2 py-0.5 rounded-full ${item.positiveState.badgeColor}`}
                    >
                      {item.positiveState.badge}
                    </Badge>
                  </div>
                  <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300 pl-1">
                    {item.positiveState.points.map((pt, pIdx) => (
                      <li key={pIdx} className="flex items-start gap-2 leading-relaxed font-normal">
                        <span className="text-teal-600 dark:text-teal-400 font-bold shrink-0 mt-0.5">•</span>
                        <span>{pt}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="p-4 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/40 dark:bg-amber-950/20 space-y-2.5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <span className="text-xs font-bold text-amber-950 dark:text-amber-100 flex items-center gap-2 flex-wrap">
                      <span className="px-2 py-0.5 bg-amber-600 text-white rounded text-[10px] font-bold tracking-wider uppercase shadow-xs">
                        {item.negativeState.tag}
                      </span>
                      <ArrowRightLeft className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                      <span>{item.negativeState.title}</span>
                    </span>
                    <Badge
                      variant="outline"
                      className={`text-[10px] font-semibold self-start sm:self-auto shrink-0 px-2 py-0.5 rounded-full ${item.negativeState.badgeColor}`}
                    >
                      {item.negativeState.badge}
                    </Badge>
                  </div>
                  <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300 pl-1">
                    {item.negativeState.points.map((pt, pIdx) => (
                      <li key={pIdx} className="flex items-start gap-2 leading-relaxed font-normal">
                        <span className="text-amber-600 dark:text-amber-400 font-bold shrink-0 mt-0.5">•</span>
                        <span>{pt}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
};
