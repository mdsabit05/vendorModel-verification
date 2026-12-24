import { useQuery } from "@tanstack/react-query";
import { api } from "@/services/api";

export function useSession() {
  return useQuery({ queryKey: ["session"], queryFn: async () => (await api.auth.session())?.user ?? null, staleTime: 30000 });
}
