import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
} from "@tanstack/react-table";
import { useState } from "react";
import type { Lead } from "@/lib/api";
import { post, type Customer } from "@/lib/crm";
import { go } from "@/lib/router";
import StatusBadge from "./StatusBadge";

function AddToCrm({ leadId }: { leadId: string }) {
  const [state, setState] = useState<"idle" | "busy" | "error">("idle");
  return (
    <button
      className="whitespace-nowrap rounded-md border px-2 py-1 text-xs text-slate-700 hover:bg-slate-100 disabled:opacity-50"
      disabled={state === "busy"}
      title={state === "error" ? "Couldn't add this lead. Try again." : undefined}
      onClick={async () => {
        setState("busy");
        try {
          const customer = await post<Customer>(`/customers/from-lead/${leadId}`);
          go(`/customers/${customer.id}`);
        } catch {
          setState("error");
        }
      }}
    >
      {state === "error" ? "Retry" : "Add to CRM"}
    </button>
  );
}

const columns: ColumnDef<Lead>[] = [
  {
    header: "City",
    accessorFn: (row) => row.cities?.name ?? "—",
  },
  {
    header: "County",
    accessorFn: (row) => row.counties?.name ?? "—",
  },
  {
    header: "Project type",
    accessorKey: "project_type",
    cell: (info) => info.getValue() ?? "—",
  },
  {
    header: "Est. value",
    accessorKey: "project_value_estimate",
    cell: (info) => {
      const value = info.getValue<number | null>();
      return value ? `$${value.toLocaleString()}` : "—";
    },
  },
  {
    header: "Address",
    accessorFn: (row) => [row.address, row.city].filter(Boolean).join(", ") || "—",
  },
  {
    header: "Contact",
    accessorFn: (row) => row.contact_name ?? row.contact_phone ?? "—",
  },
  {
    header: "Status",
    accessorKey: "status",
    cell: (info) => <StatusBadge status={info.getValue<string>()} />,
  },
  {
    header: "Scraped",
    accessorKey: "scraped_at",
    cell: (info) => new Date(info.getValue<string>()).toLocaleDateString(),
  },
  {
    header: "",
    id: "actions",
    cell: (info) => <AddToCrm leadId={info.row.original.id} />,
  },
];

export default function LeadsTable({ leads, loading }: { leads: Lead[]; loading: boolean }) {
  const table = useReactTable({
    data: leads,
    columns,
    getCoreRowModel: getCoreRowModel(),
  });

  return (
    <div className="overflow-x-auto rounded-lg border bg-white">
      <table className="w-full text-sm">
        <thead className="border-b bg-slate-50 text-left text-slate-500">
          {table.getHeaderGroups().map((headerGroup) => (
            <tr key={headerGroup.id}>
              {headerGroup.headers.map((header) => (
                <th key={header.id} className="px-4 py-3 font-medium">
                  {flexRender(header.column.columnDef.header, header.getContext())}
                </th>
              ))}
            </tr>
          ))}
        </thead>
        <tbody>
          {loading ? (
            <tr>
              <td colSpan={columns.length} className="px-4 py-8 text-center text-slate-400">
                Loading leads…
              </td>
            </tr>
          ) : leads.length === 0 ? (
            <tr>
              <td colSpan={columns.length} className="px-4 py-8 text-center text-slate-400">
                No leads match these filters yet.
              </td>
            </tr>
          ) : (
            table.getRowModel().rows.map((row) => (
              <tr key={row.id} className="border-b last:border-0 hover:bg-slate-50">
                {row.getVisibleCells().map((cell) => (
                  <td key={cell.id} className="px-4 py-3">
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
