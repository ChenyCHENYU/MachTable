import {
  useMachTableController, useMachTableQuery as useVueQuery,
  type MachTableQueryBindings as VueBindings, type UseMachTableQueryReturn as VueQueryReturn,
  type UseMachTableControllerReturn as VueControllerReturn
} from "@agile-team/mach-table-vue/workflows";
import {
  useMachTableController as useReactController, useMachTableQuery as useReactQuery,
  type MachTableQueryBindings as ReactBindings, type UseMachTableQueryReturn as ReactQueryReturn
} from "@agile-team/mach-table-react/workflows";

interface Row { id: string }
const query = {};
const request = async () => ({ rows: [{ id: "first" }], total: 1 });

export function useVueBindingFixture(
  legacyBindings: VueQueryReturn<Row>["bindings"],
  legacyControllerBindings: VueControllerReturn<Row>["bindings"]
): void {
  const remote = useVueQuery({ query, rowKey: "id", request });
  const binding: VueBindings<Row> = remote.bindings.value;
  const compatible: ReactBindings<Row> = binding;
  const page: number = binding.pagination.page;
  const mode: "server" = binding.pagination.mode;
  const controller = useMachTableController({ query: { query, rowKey: "id", request } });
  const controllerMode: "server" = controller.bindings.value.pagination.mode;
  const total: number = controller.query.bindings.value.pagination.total;
  const controllerClassic = { ...controller.bindings.value.pagination, variant: "classic" as const };
  const classic = { ...binding, pagination: { ...binding.pagination, variant: "classic" as const } };
  const legacyQuery: VueQueryReturn<Row> = { ...remote, bindings: legacyBindings };
  const legacyController: VueControllerReturn<Row> = { ...controller, query: legacyQuery, bindings: legacyControllerBindings };
  // @ts-expect-error Actual query bindings always own server pagination.
  const client: "client" = binding.pagination.mode;
  void { compatible, page, mode, controllerMode, total, controllerClassic, classic, legacyQuery, legacyController, client };
}

export function useReactBindingFixture(): void {
  const remote = useReactQuery({ query, rowKey: "id", request });
  const binding: ReactBindings<Row> = remote.bindings;
  const pageSize: number = binding.pagination.pageSize;
  const mode: "server" = binding.pagination.mode;
  const legacy: ReactQueryReturn<Row> = { ...remote, bindings: { pagination: false } };
  const classic = { ...binding, pagination: { ...binding.pagination, variant: "classic" as const } };
  void { pageSize, mode, classic, legacy };
}

/** Direct hook results must remain nameable when an application emits declarations. */
export function useDirectVueQueryFixture() {
  return useVueQuery({ query, rowKey: "id", request });
}

export function useDirectReactQueryFixture() {
  return useReactQuery({ query, rowKey: "id", request });
}

export function useSubmitQueryFixture(criteria: { keyword: string }): void {
  const options = { query: criteria, rowKey: "id", request };
  const vue = useVueQuery(options);
  const react = useReactQuery(options);
  const controller = useMachTableController({ query: options });
  const reactController = useReactController({ query: react });
  void reactController.query?.submitQuery(criteria);
  // @ts-expect-error The controller preserves the query hook's input type.
  void reactController.query?.submitQuery({ keyword: 1 });
  const results: Promise<boolean>[] = [
    vue.submitQuery(criteria), react.submitQuery(criteria), controller.query.submitQuery(criteria)
  ];
  // @ts-expect-error The query adapter retains the submitted criteria type.
  void vue.submitQuery({ keyword: 1 });
  // @ts-expect-error React and Vue accept the same typed criteria.
  void react.submitQuery({ keyword: 1 });
  void results;
}
