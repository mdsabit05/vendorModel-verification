import type { HTMLAttributes, TdHTMLAttributes, ThHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export const Table = ({ className, ...p }: HTMLAttributes<HTMLTableElement>) => <div className="overflow-x-auto"><table className={cn("w-full text-[13px]", className)} {...p} /></div>;
export const Th = ({ className, ...p }: ThHTMLAttributes<HTMLTableCellElement>) => <th className={cn("eyebrow border-b border-line px-4 py-2.5 text-left font-medium", className)} {...p} />;
export const Td = ({ className, ...p }: TdHTMLAttributes<HTMLTableCellElement>) => <td className={cn("border-b border-line-soft px-4 py-2.5 align-middle", className)} {...p} />;
export const Tr = ({ className, ...p }: HTMLAttributes<HTMLTableRowElement>) => <tr className={cn("hover:bg-[#1d1e1f]", className)} {...p} />;
