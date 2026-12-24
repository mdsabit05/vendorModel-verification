import { api } from "@vv/api-client";
import { QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

export { api };
export const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, staleTime: 5000 } } });
export const useGet = <T = any>(path: string | null, opts: { refetchMs?: number } = {}) =>
  useQuery<T>({ queryKey: [path], queryFn: () => api.get<T>(path!), enabled: !!path, refetchInterval: opts.refetchMs });
export function usePost<T = any>(invalidate: string[] = []) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: ({ path, body, method = "post" }: { path: string; body?: unknown; method?: "post" | "patch" | "del" }) => (method === "post" ? api.post<T>(path, body) : method === "patch" ? api.patch<T>(path, body) : api.del<T>(path)),
    onSuccess: () => { invalidate.forEach((k) => qc.invalidateQueries({ queryKey: [k] })); qc.invalidateQueries(); } });
}
