import {
  LayoutDashboard,
  Network,
  FileText,
  Database,
  Earth,
  Sprout,
  ChartNoAxesCombined,
  User,
  UsersRound,
  CloudRain,
  TrendingUp,
  Compass,
  Globe,
  Radio,
  SlidersHorizontal,
  Wrench,
  Trees,
  Park,
  UploadCloud,
  LucideIcon,
} from "lucide-react"

export interface NavigationItem {
  name: string
  href: string
  icon: LucideIcon
  requiredRole?: string[]
  roles?: ("Admin" | "User")[]
  isSubmenu?: boolean
}

export const dashboardNavigation: NavigationItem[] = [
  { name: "Beranda", href: "/dashboard", icon: LayoutDashboard, roles: ["Admin", "User"] },
  { name: "Perangkat", href: "/dashboard/perangkat", icon: Network, roles: ["Admin"] },
  { name: "Stasiun Benchmark", href: "/dashboard/perangkat-benchmark", icon: Radio, roles: ["Admin"] },
  { name: "Sistem Informasi Geografis", href: "/dashboard/peta", icon: Earth, roles: ["Admin", "User"] },
  { name: "Agrometeorologi", href: "/dashboard/agromet", icon: Sprout, roles: ["Admin", "User"] },
  { name: "Meteorologi", href: "/dashboard/meteorologi", icon: ChartNoAxesCombined, roles: ["Admin"] },
  { name: "Klimatologi", href: "/dashboard/klimatologi", icon: TrendingUp, roles: ["Admin", "User"] },
  { name: "Indeks Iklim Global", href: "/dashboard/pengendali-iklim", icon: Globe, roles: ["Admin", "User"] },
  { name: "Indeks Monsun", href: "/dashboard/indeks-monsun", icon: Compass, roles: ["Admin", "User"] },
  { name: "Dinamika Tropis", href: "/dashboard/dinamika-tropis", icon: Trees, roles: ["Admin", "User"] },
  { name: "Kualitas Udara", href: "/dashboard/kualitas-udara", icon: Park, roles: ["Admin", "User"] },
  { name: "Kalibrasi & Validasi", href: "/dashboard/kalibrasi", icon: SlidersHorizontal, roles: ["Admin"] },
  { name: "Basis Data", href: "/dashboard/data", icon: Database, roles: ["Admin"] },
  { name: "Koreksi Data", href: "/dashboard/koreksi-data", icon: Wrench, roles: ["Admin"] },
  { name: "Laporan Cuaca", href: "/dashboard/laporan", icon: FileText, roles: ["Admin"] },
  { name: "PWS Klien", href: "/dashboard/pws", icon: UploadCloud, roles: ["Admin"] },
  { name: "Prakirawan Cuaca", href: "/dashboard/prakirawan", icon: CloudRain, roles: ["Admin"] },
  { name: "Profil", href: "/dashboard/profil", icon: User, roles: ["Admin", "User"] },
  { name: "Manajemen", href: "/dashboard/pengelola", icon: UsersRound, roles: ["Admin"] },
]
