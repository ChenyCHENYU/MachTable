import {
  MachTable,
  MachTablePlugin,
  createColumnHelper,
  defineMachTableConfig,
  defineVueTableConfig,
  type VueColumnDefinition,
  type MachTableVueProps
} from "@agile-team/mach-table-vue";
import { MachTableToolbar } from "@agile-team/mach-table-vue/ui";
import {
  useMachTableEditing,
  useMachTableController,
  useMachTableQuery
} from "@agile-team/mach-table-vue/workflows";

interface Row { id: string; name: string; amount: number }

const rows: Row[] = [{ id: "1", name: "Ada", amount: 12 }];

export const component = MachTable;
export const plugin = MachTablePlugin;
export const workflows = [useMachTableEditing, useMachTableQuery, useMachTableController];
export const toolbar = MachTableToolbar;
export const props: MachTableVueProps<Row> = {
  columnDefs: [{ field: "name", render: (row) => row.name }],
  rowData: rows,
  rowKey: "id"
};

export const inferredConfig = defineVueTableConfig({
  rowData: rows,
  columnDefs: [{
    headerName: "Order",
    children: [{ field: "amount", render: (row, index, params) => {
      // @ts-expect-error Typed rowData must also type nested Vue render callbacks.
      void row.missing;
      // @ts-expect-error Vue renderer params retain the same row type.
      void params.data?.missing;
      return `${index}: ${row.amount.toFixed(2)}`;
    } }]
  }]
});

export function dynamicColumns(columnDefs?: VueColumnDefinition<Row>[] | null): MachTableVueProps<Row> {
  return { columnDefs, rowData: rows };
}

// Keep shared presentation options narrow so they do not fix later row inference to object.
const sharedLayout = { rowHeight: 30, pagination: { variant: "numbered" } } satisfies MachTableVueProps;
export const reusedLayout = defineVueTableConfig({
  ...sharedLayout,
  rowData: rows,
  columnDefs: [{ field: "name", render: (row) => {
    // @ts-expect-error Spreading presentation-only options must not erase the inferred row.
    void row.missing;
    return row.name;
  } }]
});

export const explicitConfig = defineVueTableConfig<Row>({
  columnDefs: [{ field: "name", render: (row) => row.name }]
});

const column = createColumnHelper<Row>();
export const strictAmount = column.accessor("amount", {
  render: (row, index, params) => {
    // @ts-expect-error Accessors preserve their field's number type in Vue renderers.
    params.value.toUpperCase();
    return `${index}: ${row.name} ${params.value.toFixed(2)}`;
  },
  valueFormatter: ({ value }) => {
    // @ts-expect-error The existing Core helper infers number from the field.
    value.toUpperCase();
    return value.toFixed(2);
  }
});
// @ts-expect-error Static field paths are checked by the existing Core helper.
column.accessor("ammount");

export const displayColumn = column.display({
  colId: "summary",
  render: (row, _index, params) => {
    // @ts-expect-error Display values remain unknown unless explicitly specified.
    params.value.toFixed();
    return row.name;
  }
});
export const typedDisplay = column.display<number>({
  colId: "total",
  valueGetter: ({ data }) => data?.amount ?? 0,
  render: (row, _index, params) => `${row.name} ${params.value.toFixed(2)}`
});
export const columnGroup = column.group({
  headerName: "Customer",
  children: [{ field: "name", render: (row) => {
    // @ts-expect-error Group definitions contextually type nested Vue renderers.
    void row.missing;
    return row.name;
  } }, strictAmount, typedDisplay]
});

export function dynamicColumn(field: string) {
  return createColumnHelper<Record<string, string>>().accessor(field, {
    render: (_row, _index, params) => params.value.toUpperCase()
  });
}

export const applicationConfig = defineMachTableConfig({
  defaults: { pagination: false, defaultColDef: { sortable: true } }
});
