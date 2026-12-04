<script setup lang="ts">
import { ref } from "vue";
import {
  MachTable,
  createColumnHelper,
  defineVueTableConfig,
  useMachTable,
  type MachTableVueExposed,
  type SelectionChangedEvent
} from "@agile-team/mach-table-vue";
import { MachTableToolbar } from "@agile-team/mach-table-vue/ui";

interface Order {
  id: string;
  customer: { name: string };
  amount: number;
}

const column = createColumnHelper<Order>();
const columns = [
  column.accessor("customer.name", {
    headerName: "客户",
    render: (row, _index, params) => `${row.id}: ${params.value.toUpperCase()}`
  }),
  column.accessor("amount", { headerName: "金额", editable: true })
];
const rows: Order[] = [{ id: "o-1", customer: { name: "Ada" }, amount: 99 }];
const rendered = defineVueTableConfig({
  rowData: rows,
  columnDefs: [{ field: "customer.name", render: (row) => row.customer.name }]
});
const table = useMachTable<Order>({ selection: true });
const exposed = ref<MachTableVueExposed<Order> | null>(null);
const search = ref("");

function onSelectionChanged(event: SelectionChangedEvent<Order>) {
  event.selectedRows.forEach((row) => row.amount.toFixed(2));
}
</script>

<template>
  <MachTableToolbar
    v-model="search"
    :api="table.api.value"
    :selected-count="table.selectedRows.value.length"
  />
  <MachTable
    :ref="table.ref"
    :column-defs="columns"
    :row-data="rows"
    row-key="id"
    row-selection="multiple"
    :pagination="{ variant: 'numbered' }"
    @selection-changed="onSelectionChanged"
  />
  <MachTable
    ref="exposed"
    :column-defs="columns"
    :row-data="rows"
    row-key="id"
    :pagination="{ variant: 'classic' }"
  />
  <MachTable v-bind="rendered" />
</template>
