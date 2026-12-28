import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { api, type Group } from "./api";

/** A group, kept fresh: every few seconds the phone asks whether anything is new, and only then reads it. */
export function useGroup(id: string) {
  const group = useQuery({ queryKey: ["group", id], queryFn: () => api<Group>(`/groups/${id}`) });
  const version = useQuery({ queryKey: ["version", id], queryFn: () => api<{ version: number }>(`/groups/${id}/version`), refetchInterval: 5000, enabled: group.isSuccess, retry: false });
  const have = group.data?.version, now = version.data?.version, { refetch } = group;
  useEffect(() => {
    if (have !== undefined && now !== undefined && now > have) void refetch();
  }, [have, now, refetch]);
  const names = useMemo(() => new Map(group.data?.members.map((m) => [m.id, m.id === group.data.me ? "You" : m.name]) ?? []), [group.data]);
  return { ...group, names };
}
