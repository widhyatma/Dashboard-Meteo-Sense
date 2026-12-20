"use client";

import React, { useState, useEffect, useMemo, useCallback } from "react";
import {
  UsersRound,
  UserPlus,
  RefreshCw,
  ShieldCheck,
  User as UserIcon,
  UserCheck,
  UserX,
  Search,
  Copy,
  Check,
  Edit,
  Trash2,
  MoreVertical,
  Mail,
  Globe,
  AlertTriangle,
  CheckCircle2,
  X,
  Lock,
  Loader2,
  Link2,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { Toaster } from "@/components/ui/toaster";
import { PageHeaderBanner } from "@/components/ui/PageHeaderBanner";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  formatAuthTimestampDual,
  type AdminUserRecord,
  type AdminUsersSummary,
  type CreateAdminUserPayload,
  type UpdateAdminUserPayload,
} from "@/lib/adminUsersTypes";
import {
  AdminUsersApiError,
  createAdminUserRequest,
  deleteAdminUserRequest,
  fetchAdminUsers,
  updateAdminUserRequest,
} from "@/components/pengelola/adminUsersClient";
import { AddUserDialog } from "@/components/pengelola/AddUserDialog";
import { EditUserDialog } from "@/components/pengelola/EditUserDialog";
import { ToggleStatusDialog } from "@/components/pengelola/ToggleStatusDialog";
import { DeleteUserDialog } from "@/components/pengelola/DeleteUserDialog";

const DEFAULT_SUMMARY: AdminUsersSummary = {
  total: 0,
  adminCount: 0,
  activeCount: 0,
  disabledCount: 0,
  unsyncedClaimCount: 0,
};

function renderProviderBadges(providers: string[]) {
  if (providers.length === 0) {
    return <span className="text-[11px] text-slate-400">-</span>;
  }
  return (
    <div className="flex flex-wrap items-center gap-1">
      {providers.map((providerId) => {
        if (providerId === "password") {
          return (
            <Badge
              key={providerId}
              variant="outline"
              className="text-[10px] gap-1 px-1.5 py-0.5 border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60"
            >
              <Mail className="h-3 w-3 text-indigo-500" />
              Email
            </Badge>
          );
        }
        if (providerId === "google.com") {
          return (
            <Badge
              key={providerId}
              variant="outline"
              className="text-[10px] gap-1 px-1.5 py-0.5 border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300"
            >
              <Globe className="h-3 w-3" />
              Google
            </Badge>
          );
        }
        return (
          <Badge key={providerId} variant="outline" className="text-[10px] px-1.5 py-0.5">
            {providerId}
          </Badge>
        );
      })}
    </div>
  );
}

export default function ManagerPage() {
  const { user, profile, loading: authLoading } = useAuth();
  const { toast } = useToast();

  const [users, setUsers] = useState<AdminUserRecord[]>([]);
  const [summary, setSummary] = useState<AdminUsersSummary>(DEFAULT_SUMMARY);
  const [loading, setLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [syncingUid, setSyncingUid] = useState<string | null>(null);
  const [copiedUid, setCopiedUid] = useState<string | null>(null);

  // Server error / unconfigured (503) state
  const [configError, setConfigError] = useState<{
    message: string;
    missingEnvVars: string[];
  } | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);

  // Filter states
  const [searchText, setSearchText] = useState("");
  const [roleFilter, setRoleFilter] = useState<"all" | "Admin" | "User">("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "disabled">("all");

  // Modal states
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<AdminUserRecord | null>(null);
  const [toggleTarget, setToggleTarget] = useState<AdminUserRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AdminUserRecord | null>(null);

  const isAdmin = profile?.role === "Admin";

  const loadUsers = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setConfigError(null);
    setFetchError(null);

    try {
      const res = await fetchAdminUsers(user);
      setUsers(res.users);
      setSummary(res.summary);
    } catch (err) {
      if (err instanceof AdminUsersApiError && err.status === 503) {
        setConfigError({
          message: err.message,
          missingEnvVars:
            err.missingEnvVars && err.missingEnvVars.length > 0
              ? err.missingEnvVars
              : [
                  "FIREBASE_PROJECT_ID",
                  "FIREBASE_CLIENT_EMAIL",
                  "FIREBASE_PRIVATE_KEY",
                ],
        });
      } else {
        const message =
          err instanceof Error ? err.message : "Gagal memuat daftar pengguna.";
        setFetchError(message);
        toast({
          variant: "destructive",
          title: "Gagal Memuat Pengguna",
          description: message,
        });
      }
    } finally {
      setLoading(false);
    }
  }, [user, toast]);

  useEffect(() => {
    if (!authLoading && user && isAdmin) {
      loadUsers();
    } else if (!authLoading) {
      setLoading(false);
    }
  }, [authLoading, user, isAdmin, loadUsers]);

  const filteredUsers = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter !== "all" && u.role !== roleFilter) return false;
      if (statusFilter === "active" && u.disabled) return false;
      if (statusFilter === "disabled" && !u.disabled) return false;
      if (q) {
        const haystack = `${u.email} ${u.displayName} ${u.uid}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [users, searchText, roleFilter, statusFilter]);

  const hasActiveFilter =
    Boolean(searchText.trim()) || roleFilter !== "all" || statusFilter !== "all";

  const handleResetFilters = () => {
    setSearchText("");
    setRoleFilter("all");
    setStatusFilter("all");
  };

  const handleCopyUid = async (uid: string) => {
    try {
      await navigator.clipboard.writeText(uid);
      setCopiedUid(uid);
      toast({
        title: "UID Disalin",
        description: uid,
      });
      setTimeout(() => {
        setCopiedUid((prev) => (prev === uid ? null : prev));
      }, 1800);
    } catch {
      toast({
        variant: "destructive",
        title: "Gagal Menyalin UID",
        description: "Browser memblokir akses clipboard.",
      });
    }
  };

  const handleAddUser = async (payload: CreateAdminUserPayload) => {
    if (!user) return;
    setIsSubmitting(true);
    try {
      const res = await createAdminUserRequest(user, payload);
      toast({
        variant: "success",
        title: "Pengguna Berhasil Dibuat",
        description: `${res.user.email} (${res.user.role}) telah ditambahkan.`,
      });
      setIsAddOpen(false);
      await loadUsers();
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Gagal Membuat Pengguna",
        description: err instanceof Error ? err.message : "Terjadi kesalahan.",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleEditUser = async (uid: string, payload: UpdateAdminUserPayload) => {
    if (!user) return;
    setIsSubmitting(true);
    try {
      const res = await updateAdminUserRequest(user, uid, payload);
      toast({
        variant: "success",
        title: "Profil Diperbarui",
        description: res.revokedSessions
          ? `${res.user.email} diperbarui dan sesi refresh aktif telah dicabut.`
          : `${res.user.email} berhasil diperbarui.`,
      });
      setEditTarget(null);
      await loadUsers();
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Gagal Memperbarui Pengguna",
        description: err instanceof Error ? err.message : "Terjadi kesalahan.",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSyncClaim = async (target: AdminUserRecord) => {
    if (!user) return;
    setSyncingUid(target.uid);
    try {
      await updateAdminUserRequest(user, target.uid, {
        syncClaimOnly: true,
        role: target.role,
      });
      toast({
        variant: "success",
        title: "Custom Claim Tersinkron",
        description: `Role ${target.role} untuk ${target.email || target.uid} telah disinkronkan ke Firebase Auth.`,
      });
      await loadUsers();
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Gagal Sinkron Claim",
        description: err instanceof Error ? err.message : "Terjadi kesalahan.",
      });
    } finally {
      setSyncingUid(null);
    }
  };

  const handleConfirmToggleStatus = async (
    target: AdminUserRecord,
    nextDisabled: boolean
  ) => {
    if (!user) return;
    setIsSubmitting(true);
    try {
      await updateAdminUserRequest(user, target.uid, { disabled: nextDisabled });
      toast({
        variant: "success",
        title: nextDisabled ? "Akun Dinonaktifkan" : "Akun Diaktifkan",
        description: nextDisabled
          ? `${target.email} dinonaktifkan dan sesi refresh dicabut.`
          : `${target.email} dapat kembali login.`,
      });
      setToggleTarget(null);
      await loadUsers();
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Gagal Mengubah Status",
        description: err instanceof Error ? err.message : "Terjadi kesalahan.",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmDelete = async (target: AdminUserRecord) => {
    if (!user) return;
    setIsSubmitting(true);
    try {
      await deleteAdminUserRequest(user, target.uid);
      toast({
        variant: "success",
        title: "Akun Dihapus Permanen",
        description: `${target.email || target.uid} telah dihapus dari Firebase Authentication.`,
      });
      setDeleteTarget(null);
      await loadUsers();
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Gagal Menghapus Pengguna",
        description: err instanceof Error ? err.message : "Terjadi kesalahan.",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  if (authLoading) {
    return (
      <div className="space-y-4 pb-12">
        <Skeleton className="h-28 w-full rounded-xl" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-24 w-full rounded-xl" />
          ))}
        </div>
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="space-y-6 pb-12">
        <Toaster />
        <PageHeaderBanner
          gradient="indigo"
          icon={UsersRound}
          title="Manajemen Pengguna"
          subtitle="Kontrol akun sistem dan hak akses administrator"
        />
        <Card className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs max-w-xl mx-auto">
          <CardContent className="p-8 text-center space-y-3">
            <div className="h-12 w-12 rounded-xl bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 flex items-center justify-center mx-auto">
              <Lock className="h-6 w-6" />
            </div>
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Akses Terbatas
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Halaman manajemen pengguna Firebase Authentication hanya dapat diakses oleh akun dengan hak akses <strong>Admin</strong>.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-12">
      <Toaster />

      {/* 1. Header Banner */}
      <PageHeaderBanner
        gradient="indigo"
        icon={UsersRound}
        title="Manajemen Pengguna"
        subtitle="Kelola akun Firebase Authentication, peran hak akses, status aktif, dan sinkronisasi Custom Claims."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={loadUsers}
              disabled={loading}
              className="gap-1.5 h-8 text-xs font-semibold bg-white/10 hover:bg-white/20 text-white border-white/20"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              Segarkan
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => setIsAddOpen(true)}
              disabled={Boolean(configError)}
              className="gap-1.5 h-8 text-xs font-semibold bg-indigo-500 hover:bg-indigo-600 text-white shadow-sm"
            >
              <UserPlus className="h-3.5 w-3.5" />
              Tambah Pengguna
            </Button>
          </div>
        }
      />

      {/* 2. Server Configuration Alert (HTTP 503) */}
      {configError && (
        <Alert className="rounded-xl border-amber-400/70 bg-amber-50/80 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200">
          <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
          <AlertTitle className="text-sm font-bold">
            Kredensial Server Firebase Admin Belum Dikonfigurasi
          </AlertTitle>
          <AlertDescription className="text-xs mt-1.5 space-y-2">
            <p>{configError.message}</p>
            <p>
              Tambahkan variabel environment berikut pada pengaturan server (Vercel Environment Variables atau <code className="font-mono">.env.local</code>):
            </p>
            <div className="flex flex-wrap gap-1.5">
              {configError.missingEnvVars.map((envName) => (
                <code
                  key={envName}
                  className="px-2 py-0.5 rounded-md bg-white/80 dark:bg-slate-900 border border-amber-300 dark:border-amber-800 font-mono text-[11px] font-semibold"
                >
                  {envName}
                </code>
              ))}
              <span className="text-[11px] self-center text-amber-700 dark:text-amber-300">
                (atau <code className="font-mono font-semibold">FIREBASE_SERVICE_ACCOUNT_KEY</code> dalam format JSON)
              </span>
            </div>
          </AlertDescription>
        </Alert>
      )}

      {/* Generic Fetch Error Alert */}
      {fetchError && !configError && (
        <Alert className="rounded-xl border-rose-300 dark:border-rose-800 bg-rose-50/80 dark:bg-rose-950/30 text-rose-800 dark:text-rose-200">
          <AlertTriangle className="h-4 w-4 text-rose-600 dark:text-rose-400" />
          <AlertTitle className="text-xs font-bold">Gagal Memuat Data Pengguna</AlertTitle>
          <AlertDescription className="text-xs mt-1 flex flex-wrap items-center justify-between gap-2">
            <span>{fetchError}</span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={loadUsers}
              className="h-7 text-xs border-rose-300 dark:border-rose-700"
            >
              Coba Lagi
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {/* 3. 4 Kartu KPI Ringkas */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <Card className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs">
          <CardContent className="p-4 flex flex-col justify-between h-full">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span className="font-medium">Total Akun</span>
              <span className="h-7 w-7 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                <UsersRound className="h-4 w-4" />
              </span>
            </div>
            <div className="mt-2">
              <div className="text-2xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-slate-100 leading-tight">
                {summary.total.toLocaleString("id-ID")}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                {summary.unsyncedClaimCount > 0
                  ? `${summary.unsyncedClaimCount} claim belum sinkron`
                  : "Seluruh claim tersinkron"}
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs">
          <CardContent className="p-4 flex flex-col justify-between h-full">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span className="font-medium">Jumlah Admin</span>
              <span className="h-7 w-7 rounded-lg bg-violet-50 dark:bg-violet-950/50 text-violet-600 dark:text-violet-400 flex items-center justify-center">
                <ShieldCheck className="h-4 w-4" />
              </span>
            </div>
            <div className="mt-2">
              <div className="text-2xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-slate-100 leading-tight">
                {summary.adminCount.toLocaleString("id-ID")}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Hak akses penuh sistem
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs">
          <CardContent className="p-4 flex flex-col justify-between h-full">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span className="font-medium">Akun Aktif</span>
              <span className="h-7 w-7 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                <UserCheck className="h-4 w-4" />
              </span>
            </div>
            <div className="mt-2">
              <div className="text-2xl font-extrabold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 leading-tight">
                {summary.activeCount.toLocaleString("id-ID")}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Diizinkan login
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs">
          <CardContent className="p-4 flex flex-col justify-between h-full">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span className="font-medium">Akun Nonaktif</span>
              <span className="h-7 w-7 rounded-lg bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 flex items-center justify-center">
                <UserX className="h-4 w-4" />
              </span>
            </div>
            <div className="mt-2">
              <div className="text-2xl font-extrabold font-mono tabular-nums text-rose-600 dark:text-rose-400 leading-tight">
                {summary.disabledCount.toLocaleString("id-ID")}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Login diblokir sementara
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* 4. Toolbar Filter */}
      <Card className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs">
        <CardContent className="p-3.5 flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-2.5" />
            <Input
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Cari email, nama tampilan, atau UID..."
              className="pl-8 h-9 text-xs bg-white dark:bg-slate-950"
            />
          </div>

          <Select
            value={roleFilter}
            onValueChange={(v) => setRoleFilter(v as "all" | "Admin" | "User")}
          >
            <SelectTrigger className="h-9 text-xs w-full sm:w-[150px] bg-white dark:bg-slate-950">
              <SelectValue placeholder="Filter Role" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all" className="text-xs">Semua Role</SelectItem>
              <SelectItem value="Admin" className="text-xs">Admin</SelectItem>
              <SelectItem value="User" className="text-xs">User</SelectItem>
            </SelectContent>
          </Select>

          <Select
            value={statusFilter}
            onValueChange={(v) => setStatusFilter(v as "all" | "active" | "disabled")}
          >
            <SelectTrigger className="h-9 text-xs w-full sm:w-[155px] bg-white dark:bg-slate-950">
              <SelectValue placeholder="Filter Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all" className="text-xs">Semua Status</SelectItem>
              <SelectItem value="active" className="text-xs">Aktif</SelectItem>
              <SelectItem value="disabled" className="text-xs">Nonaktif</SelectItem>
            </SelectContent>
          </Select>

          {hasActiveFilter && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleResetFilters}
              className="h-9 px-2.5 text-xs gap-1 text-slate-600 dark:text-slate-300 hover:text-rose-600"
            >
              <X className="h-3.5 w-3.5" />
              Reset
            </Button>
          )}
        </CardContent>
      </Card>

      {/* 5. Tabel Pengguna Responsif */}
      <Card className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs overflow-hidden">
        <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-400">
          <span className="font-medium">
            Menampilkan{" "}
            <strong className="font-mono text-slate-900 dark:text-slate-100">
              {filteredUsers.length.toLocaleString("id-ID")}
            </strong>{" "}
            dari{" "}
            <strong className="font-mono text-slate-900 dark:text-slate-100">
              {users.length.toLocaleString("id-ID")}
            </strong>{" "}
            akun
          </span>
          {loading && (
            <span className="inline-flex items-center gap-1.5 text-indigo-600 dark:text-indigo-400">
              <Loader2 className="h-3 w-3 animate-spin" />
              Memuat akun...
            </span>
          )}
        </div>

        <CardContent className="p-0 overflow-x-auto">
          {loading ? (
            <div className="p-4 space-y-3">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-14 w-full rounded-lg" />
              ))}
            </div>
          ) : filteredUsers.length === 0 ? (
            <div className="py-12 px-4 text-center text-slate-400 space-y-1.5">
              <UsersRound className="h-9 w-9 mx-auto opacity-40" />
              <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                {configError
                  ? "Data tidak dapat dimuat sebelum kredensial server dikonfigurasi."
                  : "Tidak ada akun yang cocok dengan filter pencarian."}
              </p>
            </div>
          ) : (
            <Table className="min-w-[960px]">
              <TableHeader>
                <TableRow className="bg-slate-50/70 dark:bg-slate-900/40 hover:bg-slate-50/70 dark:hover:bg-slate-900/40">
                  <TableHead className="text-xs font-semibold">Pengguna</TableHead>
                  <TableHead className="text-xs font-semibold">Provider</TableHead>
                  <TableHead className="text-xs font-semibold">Role</TableHead>
                  <TableHead className="text-xs font-semibold">Status</TableHead>
                  <TableHead className="text-xs font-semibold">Dibuat (Created)</TableHead>
                  <TableHead className="text-xs font-semibold">Login Terakhir</TableHead>
                  <TableHead className="text-xs font-semibold">UID</TableHead>
                  <TableHead className="text-xs font-semibold text-right">Aksi</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredUsers.map((row) => {
                  const isSelf = row.uid === user?.uid;
                  const createdDual = formatAuthTimestampDual(row.createdAt);
                  const lastSignInDual = formatAuthTimestampDual(row.lastSignInAt);
                  const shortUid =
                    row.uid.length > 14 ? `${row.uid.slice(0, 10)}…${row.uid.slice(-4)}` : row.uid;

                  return (
                    <TableRow key={row.uid} className="align-top">
                      {/* Pengguna */}
                      <TableCell className="py-3">
                        <div className="space-y-0.5 min-w-[200px]">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                              {row.displayName}
                            </span>
                            {isSelf && (
                              <Badge
                                variant="outline"
                                className="text-[10px] py-0 px-1.5 border-indigo-400 text-indigo-700 dark:text-indigo-300 bg-indigo-50/70 dark:bg-indigo-950/40"
                              >
                                Anda
                              </Badge>
                            )}
                          </div>
                          <div className="flex items-center gap-1 text-[11px] text-slate-600 dark:text-slate-400 font-mono">
                            <span className="break-all">{row.email || "(Tanpa Email)"}</span>
                            {row.emailVerified && (
                              <span title="Email terverifikasi" className="shrink-0">
                                <CheckCircle2 className="h-3 w-3 text-emerald-500" />
                              </span>
                            )}
                          </div>
                        </div>
                      </TableCell>

                      {/* Provider */}
                      <TableCell className="py-3">
                        {renderProviderBadges(row.providers)}
                      </TableCell>

                      {/* Role + Claim Sync */}
                      <TableCell className="py-3">
                        <div className="flex flex-col items-start gap-1">
                          <Badge
                            variant="outline"
                            className={`text-[10px] font-semibold gap-1 px-2 py-0.5 ${
                              row.role === "Admin"
                                ? "border-violet-300 dark:border-violet-700 bg-violet-50 dark:bg-violet-950/50 text-violet-700 dark:text-violet-300"
                                : "border-sky-300 dark:border-sky-700 bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300"
                            }`}
                          >
                            {row.role === "Admin" ? (
                              <ShieldCheck className="h-3 w-3" />
                            ) : (
                              <UserIcon className="h-3 w-3" />
                            )}
                            {row.role}
                          </Badge>

                          {!row.claimSynced && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={syncingUid === row.uid}
                              onClick={() => handleSyncClaim(row)}
                              className="h-6 px-1.5 text-[10px] gap-1 border-amber-300 dark:border-amber-700 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/40"
                              title="Custom Claim Firebase Auth belum selaras dengan role akun ini"
                            >
                              {syncingUid === row.uid ? (
                                <Loader2 className="h-2.5 w-2.5 animate-spin" />
                              ) : (
                                <Link2 className="h-2.5 w-2.5" />
                              )}
                              Sinkron Claim
                            </Button>
                          )}
                        </div>
                      </TableCell>

                      {/* Status */}
                      <TableCell className="py-3">
                        <div className="flex flex-col items-start gap-1">
                          <Badge
                            variant="outline"
                            className={`text-[10px] font-semibold px-2 py-0.5 ${
                              row.disabled
                                ? "border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300"
                                : "border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300"
                            }`}
                          >
                            {row.disabled ? "Nonaktif" : "Aktif"}
                          </Badge>
                          {!isSelf && (
                            <button
                              type="button"
                              onClick={() => setToggleTarget(row)}
                              className="text-[10px] font-medium text-slate-500 hover:text-indigo-600 dark:hover:text-indigo-400 underline underline-offset-2"
                            >
                              {row.disabled ? "Aktifkan" : "Nonaktifkan"}
                            </button>
                          )}
                        </div>
                      </TableCell>

                      {/* Created */}
                      <TableCell className="py-3 font-mono text-[11px] whitespace-nowrap">
                        {createdDual ? (
                          <div>
                            <div className="text-slate-800 dark:text-slate-200">{createdDual.wib}</div>
                            <div className="text-[10px] text-slate-500">{createdDual.utc}</div>
                          </div>
                        ) : (
                          <span className="text-slate-400">-</span>
                        )}
                      </TableCell>

                      {/* Last Sign In */}
                      <TableCell className="py-3 font-mono text-[11px] whitespace-nowrap">
                        {lastSignInDual ? (
                          <div>
                            <div className="text-slate-800 dark:text-slate-200">{lastSignInDual.wib}</div>
                            <div className="text-[10px] text-slate-500">{lastSignInDual.utc}</div>
                          </div>
                        ) : (
                          <span className="text-slate-400 italic text-[11px]">Belum pernah</span>
                        )}
                      </TableCell>

                      {/* UID + Copy */}
                      <TableCell className="py-3">
                        <button
                          type="button"
                          onClick={() => handleCopyUid(row.uid)}
                          title={`Salin UID: ${row.uid}`}
                          className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 hover:bg-slate-100 dark:hover:bg-slate-800 font-mono text-[10px] text-slate-700 dark:text-slate-300 transition-colors"
                        >
                          <span>{shortUid}</span>
                          {copiedUid === row.uid ? (
                            <Check className="h-3 w-3 text-emerald-500" />
                          ) : (
                            <Copy className="h-3 w-3 text-slate-400" />
                          )}
                        </button>
                      </TableCell>

                      {/* Aksi */}
                      <TableCell className="py-3 text-right">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8"
                              aria-label={`Aksi untuk ${row.email || row.uid}`}
                            >
                              <MoreVertical className="h-4 w-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-48">
                            <DropdownMenuItem
                              onClick={() => setEditTarget(row)}
                              className="text-xs cursor-pointer"
                            >
                              <Edit className="mr-2 h-3.5 w-3.5" />
                              Edit &amp; Ubah Password
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onClick={() => handleSyncClaim(row)}
                              disabled={syncingUid === row.uid}
                              className="text-xs cursor-pointer"
                            >
                              <Link2 className="mr-2 h-3.5 w-3.5" />
                              Sinkronkan Custom Claim
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onClick={() => setToggleTarget(row)}
                              disabled={isSelf}
                              className="text-xs cursor-pointer"
                            >
                              {row.disabled ? (
                                <>
                                  <UserCheck className="mr-2 h-3.5 w-3.5 text-emerald-600" />
                                  Aktifkan Akun
                                </>
                              ) : (
                                <>
                                  <UserX className="mr-2 h-3.5 w-3.5 text-amber-600" />
                                  Nonaktifkan Akun
                                </>
                              )}
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              onClick={() => setDeleteTarget(row)}
                              disabled={isSelf}
                              className="text-xs text-rose-600 focus:text-rose-600 cursor-pointer"
                            >
                              <Trash2 className="mr-2 h-3.5 w-3.5" />
                              Hapus Permanen
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Modals */}
      <AddUserDialog
        open={isAddOpen}
        onOpenChange={setIsAddOpen}
        submitting={isSubmitting}
        onSubmit={handleAddUser}
      />

      <EditUserDialog
        targetUser={editTarget}
        isSelf={Boolean(editTarget && editTarget.uid === user?.uid)}
        open={Boolean(editTarget)}
        onOpenChange={(open) => !open && setEditTarget(null)}
        submitting={isSubmitting}
        onSubmit={handleEditUser}
      />

      <ToggleStatusDialog
        targetUser={toggleTarget}
        open={Boolean(toggleTarget)}
        onOpenChange={(open) => !open && setToggleTarget(null)}
        submitting={isSubmitting}
        onConfirm={handleConfirmToggleStatus}
      />

      <DeleteUserDialog
        targetUser={deleteTarget}
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        submitting={isSubmitting}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
