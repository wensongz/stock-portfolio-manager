import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import dayjs from "dayjs";
import {
  Card,
  Select,
  Button,
  Tabs,
  Table,
  Tag,
  Row,
  Col,
  InputNumber,
  Space,
  message,
  Modal,
  Input,
  Typography,
  Alert,
} from "antd";
import {
  DeleteOutlined,
  DollarOutlined,
  StockOutlined,
  PlusOutlined,
  MinusOutlined,
  FundOutlined,
} from "@ant-design/icons";
import { useAccountStore } from "../../stores/accountStore";
import { useOptionStore } from "../../stores/optionStore";
import StatCard from "../../components/charts/StatCard";
import { useOptionReviewStore } from "../../stores/optionReviewStore";
import type {
  OptionContract,
  StockPriceInput,
} from "../../types";
import type { ColumnsType } from "antd/es/table";
import {
  buildExpiredOptionStats,
  buildExpiredUnderlyingSummaries,
  getOptionContractRowKey,
  isAllHistoryOptionReview,
  isAllHistoryOptionReviewRequest,
  resolveCurrentOptionAccount,
  resolveExpiredUnderlyingSelection,
  selectAccountOptionContracts,
} from "./expiredOptionsViewModel";
import type { ExpiredUnderlyingSummary } from "./expiredOptionsViewModel";
import {
  buildActiveUnderlyingSummaries,
  resolveActiveUnderlyingSelection,
} from "./activeOptionsViewModel";
import type { ActiveUnderlyingSummary } from "./activeOptionsViewModel";
import { formatMoney } from "../../lib/formatMoney";
import OptionsCsvImport from "./OptionsCsvImport";
import ClosedOptionDetails from "./ClosedOptionDetails";
import { copyOptionTableSelection } from "./copyOptionTableSelection";

const { Title, Text } = Typography;

/** Market → default currency (accounts have no explicit currency field). */
const marketCurrencyMap: Record<string, string> = {
  US: "USD",
  CN: "CNY",
  HK: "HKD",
};

export default function OptionsPage() {
  const { accounts, fetchAccounts } = useAccountStore();
  const {
    contracts,
    loading: optionContractsLoading,
    contractsError: optionContractsError,
    putSimulations,
    callSimulations,
    fetchContracts,
    simulateSellPut,
    simulateSellCall,
    deleteOptionRecords,
    clearSimulations,
  } = useOptionStore();
  const {
    report: optionReviewReport,
    loading: optionReviewLoading,
    error: optionReviewError,
    requestedAccountId: optionReviewRequestedAccountId,
    requestedPeriodDays: optionReviewRequestedPeriodDays,
    fetchOptionReview,
    clearOptionReview,
  } = useOptionReviewStore();

  const [selectedAccountId, setSelectedAccountId] = useState<string>(() => {
    return localStorage.getItem("options_selected_account_id") || "";
  });
  const selectedAccountIdRef = useRef(selectedAccountId);
  const activeUnderlyingSelectedByUserRef = useRef(false);
  const expiredUnderlyingSelectedByUserRef = useRef(false);
  const [stockPrices, setStockPrices] = useState<Record<string, number>>({});
  const [activeTab, setActiveTab] = useState<string>("active");
  const [selectedActiveUnderlying, setSelectedActiveUnderlying] = useState<
    string | null
  >(null);
  const [selectedExpiredUnderlying, setSelectedExpiredUnderlying] = useState<
    string | null
  >(null);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [confirmName, setConfirmName] = useState("");
  const [expandedCompletedRowKeys, setExpandedCompletedRowKeys] = useState<string[]>([]);
  const activeRecordsRef = useRef<HTMLDivElement>(null);
  const completedRecordsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleCopy = (event: ClipboardEvent) => {
      for (const root of [activeRecordsRef.current, completedRecordsRef.current]) {
        if (root) copyOptionTableSelection(event, root);
      }
    };
    document.addEventListener("copy", handleCopy);
    return () => document.removeEventListener("copy", handleCopy);
  }, []);

  useEffect(() => {
    setExpandedCompletedRowKeys([]);
  }, [selectedAccountId, selectedExpiredUnderlying]);

  const selectedAccountName = useMemo(() => {
    return accounts.find((a) => a.id === selectedAccountId)?.name || "";
  }, [accounts, selectedAccountId]);

  // Default currency of the selected account (derived from its market).
  const selectedAccountCurrency = useMemo(() => {
    const acct = accounts.find((a) => a.id === selectedAccountId);
    return acct ? marketCurrencyMap[acct.market] ?? "" : "";
  }, [accounts, selectedAccountId]);

  useEffect(() => {
    fetchAccounts();
  }, [fetchAccounts]);

  // Validate stored account ID exists; clear if account was deleted
  useEffect(() => {
    if (selectedAccountId && accounts.length > 0) {
      const exists = accounts.some((a) => a.id === selectedAccountId);
      if (!exists) {
        setSelectedAccountId("");
        localStorage.removeItem("options_selected_account_id");
      }
    }
  }, [accounts, selectedAccountId]);

  // Persist selected account
  useEffect(() => {
    selectedAccountIdRef.current = selectedAccountId;
    if (selectedAccountId) {
      localStorage.setItem("options_selected_account_id", selectedAccountId);
    }
  }, [selectedAccountId]);

  // Load data when account changes
  useEffect(() => {
    if (selectedAccountId) {
      fetchContracts(selectedAccountId);
      fetchOptionReview(selectedAccountId, null);
    } else {
      clearOptionReview();
    }
    clearSimulations();
    setStockPrices({});
    activeUnderlyingSelectedByUserRef.current = false;
    setSelectedActiveUnderlying(null);
    expiredUnderlyingSelectedByUserRef.current = false;
    setSelectedExpiredUnderlying(null);
  }, [
    selectedAccountId,
    fetchContracts,
    fetchOptionReview,
    clearOptionReview,
    clearSimulations,
  ]);

  const selectedAccountContracts = useMemo(
    () => selectAccountOptionContracts(contracts, selectedAccountId),
    [contracts, selectedAccountId],
  );

  // Calculate latest trade time from all contracts
  const latestTradeTime = useMemo(() => {
    const times = selectedAccountContracts
      .map((c) => c.traded_at)
      .filter((t): t is string => !!t);
    if (times.length === 0) return null;
    return times.sort().reverse()[0];
  }, [selectedAccountContracts]);

  // Get active and expired contracts
  const activeContracts = useMemo(
    () => selectedAccountContracts.filter((c) => c.status === "active"),
    [selectedAccountContracts]
  );
  const expiredContracts = useMemo(
    () => selectedAccountContracts.filter((c) => c.status !== "active"),
    [selectedAccountContracts]
  );
  const expiredStats = useMemo(
    () => buildExpiredOptionStats(expiredContracts),
    [expiredContracts],
  );

  // Group contracts by option_symbol for expandable display
  interface GroupedContract {
    key: string;
    option_symbol: string;
    underlying: string;
    expiry_date: string;
    strike_price: number;
    option_type: string;
    contracts: number;
    remaining_contracts: number;
    open_price: number;
    open_amount: number;
    commission: number;
    traded_at: string | null;
    close_price: number | null;
    close_code: string | null;
    close_details: OptionContract["close_details"];
    status: string;
    children?: OptionContract[];
  }

  const groupContracts = useCallback((contractsList: OptionContract[]): GroupedContract[] => {
    const grouped: Record<string, OptionContract[]> = {};
    for (const c of contractsList) {
      if (!grouped[c.option_symbol]) {
        grouped[c.option_symbol] = [];
      }
      grouped[c.option_symbol].push(c);
    }

    return Object.entries(grouped).map(([symbol, items]) => {
      if (items.length === 1) {
        const c = items[0];
        return {
          key: c.id,
          option_symbol: c.option_symbol,
          underlying: c.underlying,
          expiry_date: c.expiry_date,
          strike_price: c.strike_price,
          option_type: c.option_type,
          contracts: c.contracts,
          remaining_contracts: c.remaining_contracts,
          open_price: c.open_price,
          open_amount: c.open_amount,
          commission: c.commission,
          traded_at: c.traded_at,
          close_price: c.close_price,
          close_code: c.close_code,
          close_details: c.close_details,
          status: c.status,
        };
      }
      // Multiple contracts with same symbol: sum contracts, aggregate amounts
      const totalContracts = items.reduce((sum, c) => sum + c.contracts, 0);
      const remainingContracts = items.reduce((sum, c) => sum + c.remaining_contracts, 0);
      const totalAmount = items.reduce((sum, c) => sum + c.open_amount, 0);
      // IB commission cash flow: negative is a charge, positive is a rebate.
      const totalCommission = items.reduce((sum, c) => sum + c.commission, 0);
      const first = items[0];
      return {
        key: symbol,
        option_symbol: symbol,
        underlying: first.underlying,
        expiry_date: first.expiry_date,
        strike_price: first.strike_price,
        option_type: first.option_type,
        contracts: totalContracts,
        remaining_contracts: remainingContracts,
        open_price: first.open_price,
        open_amount: totalAmount,
        commission: totalCommission,
        traded_at: first.traded_at,
        close_price: first.close_price,
        close_code: first.close_code,
        close_details: null,
        status: first.status,
        children: items,
      };
    });
  }, []);

  const allHistoryReviewReady = isAllHistoryOptionReview(
    optionReviewReport,
    selectedAccountId,
  );
  const allHistoryReviewRequestMatches = isAllHistoryOptionReviewRequest(
    optionReviewRequestedAccountId,
    optionReviewRequestedPeriodDays,
    selectedAccountId,
  );
  const activeSummaryDate = dayjs().format("YYYY-MM-DD");

  const activeSummaryRows = useMemo(
    () =>
      buildActiveUnderlyingSummaries(
        activeContracts,
        allHistoryReviewReady && optionReviewReport
          ? optionReviewReport.underlyings
          : [],
        activeSummaryDate,
      ),
    [
      activeContracts,
      activeSummaryDate,
      allHistoryReviewReady,
      optionReviewReport,
    ],
  );

  useEffect(() => {
    setSelectedActiveUnderlying((current) =>
      resolveActiveUnderlyingSelection(
        activeSummaryRows,
        current,
        activeUnderlyingSelectedByUserRef.current,
      ),
    );
  }, [activeSummaryRows]);

  const selectedActiveContracts = useMemo(
    () =>
      groupContracts(
        activeContracts.filter(
          (contract) => contract.underlying === selectedActiveUnderlying,
        ),
      ),
    [activeContracts, groupContracts, selectedActiveUnderlying],
  );

  const expiredSummaryRows = useMemo(
    () =>
      buildExpiredUnderlyingSummaries(
        expiredContracts,
        allHistoryReviewReady && optionReviewReport
          ? optionReviewReport.underlyings
          : [],
      ),
    [expiredContracts, allHistoryReviewReady, optionReviewReport],
  );

  useEffect(() => {
    if (!allHistoryReviewRequestMatches) return;
    if (optionReviewLoading) return;
    if (!allHistoryReviewReady && !optionReviewError) return;
    setSelectedExpiredUnderlying((current) =>
      resolveExpiredUnderlyingSelection(
        expiredSummaryRows,
        current,
        expiredUnderlyingSelectedByUserRef.current,
      ),
    );
  }, [
    expiredSummaryRows,
    optionReviewError,
    optionReviewLoading,
    allHistoryReviewRequestMatches,
    allHistoryReviewReady,
  ]);

  const selectedExpiredContracts = useMemo(
    () =>
      groupContracts(
        expiredContracts.filter(
          (contract) => contract.underlying === selectedExpiredUnderlying,
        ),
      ).reverse(),
    [expiredContracts, groupContracts, selectedExpiredUnderlying],
  );

  // Get unique underlyings from active contracts for price inputs
  const activeUnderlyings = useMemo(() => {
    const set = new Set<string>();
    activeContracts.forEach((c) => set.add(c.underlying));
    return Array.from(set).sort();
  }, [activeContracts]);

  // Compute premium statistics for active contracts
  const activePremiumStats = useMemo(() => {
    const now = new Date();
    const d30 = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const d60 = new Date(now.getTime() - 60 * 24 * 60 * 60 * 1000);
    const d90 = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);

    // Robust date parser that handles IBKR CSV formats:
    // "2022-06-28, 10:57:34", "2022/9/16", "2022-06-28", etc.
    const parseDate = (s: string): Date | null => {
      // Replace comma between date and time with space
      let normalized = s.replace(",", " ");
      // Try parsing directly
      let d = new Date(normalized);
      if (!isNaN(d.getTime())) return d;
      // Try replacing dashes with slashes (Safari-friendly)
      normalized = s.replace(",", " ").replace(/-/g, "/");
      d = new Date(normalized);
      if (!isNaN(d.getTime())) return d;
      return null;
    };

    let total = 0;
    let last30 = 0;
    let last60 = 0;
    let last90 = 0;

    // Total premium: active contracts only
    // 30/60/90 day premium: include active contracts only too
    for (const c of activeContracts) {
      const amount = Math.abs(c.open_amount);
      total += amount;
      if (c.traded_at) {
        const tradedDate = parseDate(c.traded_at);
        if (tradedDate) {
          if (tradedDate >= d90) last90 += amount;
          if (tradedDate >= d60) last60 += amount;
          if (tradedDate >= d30) last30 += amount;
        }
      }
    }

    return { total, last30, last60, last90 };
  }, [activeContracts]);

  const expiredTotalPremium = useMemo(
    () =>
      expiredContracts.reduce(
        (total, contract) => total + Math.abs(contract.open_amount),
        0,
      ),
    [expiredContracts],
  );

  const handleImported = useCallback(
    (accountId: string) => {
      const refreshAccountId = resolveCurrentOptionAccount(
        accountId,
        selectedAccountIdRef.current,
      );
      if (refreshAccountId) {
        activeUnderlyingSelectedByUserRef.current = false;
        setSelectedActiveUnderlying(null);
        expiredUnderlyingSelectedByUserRef.current = false;
        setSelectedExpiredUnderlying(null);
        fetchContracts(refreshAccountId);
        fetchOptionReview(refreshAccountId, null);
      }
    },
    [fetchContracts, fetchOptionReview]
  );

  // Handle stock price change and trigger simulation
  const handlePriceChange = useCallback(
    (symbol: string, price: number | null) => {
      setStockPrices((prev) => {
        const next = { ...prev };
        if (price !== null && price > 0) {
          next[symbol] = price;
        } else {
          delete next[symbol];
        }
        return next;
      });
    },
    []
  );

  // Run simulation
  const handleSimulate = useCallback(() => {
    if (!selectedAccountId) return;
    const prices: StockPriceInput[] = Object.entries(stockPrices).map(
      ([symbol, price]) => ({ symbol, price })
    );
    simulateSellPut(selectedAccountId, prices);
    simulateSellCall(selectedAccountId, prices);
  }, [selectedAccountId, stockPrices, simulateSellPut, simulateSellCall]);

  // Auto-simulate when prices change
  useEffect(() => {
    if (Object.keys(stockPrices).length > 0 && selectedAccountId) {
      const timer = setTimeout(handleSimulate, 300);
      return () => clearTimeout(timer);
    }
  }, [stockPrices, selectedAccountId, handleSimulate]);

  // Handle delete all records
  const handleDelete = useCallback(async () => {
    if (!selectedAccountId) return;
    if (confirmName !== selectedAccountName) {
      message.warning("账户名称不匹配");
      return;
    }
    try {
      await deleteOptionRecords(selectedAccountId);
      if (
        resolveCurrentOptionAccount(
          selectedAccountId,
          selectedAccountIdRef.current,
        )
      ) {
        clearOptionReview();
        activeUnderlyingSelectedByUserRef.current = false;
        setSelectedActiveUnderlying(null);
        expiredUnderlyingSelectedByUserRef.current = false;
        setSelectedExpiredUnderlying(null);
      }
      message.success("已清除所有期权记录");
      setDeleteModalOpen(false);
      setConfirmName("");
    } catch (err) {
      message.error(`删除失败: ${err}`);
    }
  }, [
    selectedAccountId,
    deleteOptionRecords,
    clearOptionReview,
    confirmName,
    selectedAccountName,
  ]);

  const openDeleteModal = useCallback(() => {
    setConfirmName("");
    setDeleteModalOpen(true);
  }, []);

  // Table columns for active contracts
  const activeColumns = [
    {
      title: "期权标识",
      dataIndex: "option_symbol",
      key: "option_symbol",
      width: 230,
    },
    {
      title: "股票",
      dataIndex: "underlying",
      key: "underlying",
      width: 70,
      render: (v: string) => <Tag color="blue">{v}</Tag>,
    },
    {
      title: "到期日",
      dataIndex: "expiry_date",
      key: "expiry_date",
      width: 85,
    },
    {
      title: "行权价",
      dataIndex: "strike_price",
      key: "strike_price",
      width: 80,
      render: (v: number) => formatMoney(v, "USD", 2, { useGrouping: false }),
    },
    {
      title: "类型",
      dataIndex: "option_type",
      key: "option_type",
      width: 60,
      render: (v: string) => (
        <Tag color={v === "P" ? "orange" : "green"}>
          {v === "P" ? "Put" : "Call"}
        </Tag>
      ),
    },
    {
      title: "开仓合约数",
      dataIndex: "contracts",
      key: "contracts",
      width: 115,
    },
    {
      title: "未平仓合约数",
      dataIndex: "remaining_contracts",
      key: "remaining_contracts",
      width: 105,
    },
    {
      title: "开仓价",
      dataIndex: "open_price",
      key: "open_price",
      width: 70,
      render: (v: number) => formatMoney(v, "USD", 2, { useGrouping: false }),
    },
    {
      title: "开仓权利金",
      dataIndex: "open_amount",
      key: "open_amount",
      width: 100,
      render: (v: number) => (
        <Text type="success">${Math.abs(v).toLocaleString()}</Text>
      ),
    },
    {
      title: <span title="正数为佣金支出，负数为返佣；净权利金扣除净佣金支出。">佣金</span>,
      dataIndex: "commission",
      key: "commission",
      width: 100,
      render: (v: number) => (
        <Text type="secondary">
          {formatMoney(
            v === 0 ? 0 : -v,
            selectedAccountCurrency === "HKD" ? "$" : selectedAccountCurrency || "USD",
          )}
        </Text>
      ),
    },
    {
      title: "交易时间",
      dataIndex: "traded_at",
      key: "traded_at",
      width: 125,
      render: (v: string | null) => v ? v.substring(0, 10) : "-",
    },
  ];

  // Table columns for expired contracts
  const toggleCompletedRow = (record: GroupedContract) => {
    const key = getOptionContractRowKey(record);
    setExpandedCompletedRowKeys((current) =>
      current.includes(key)
        ? current.filter((item) => item !== key)
        : [...current, key],
    );
  };

  const expiredColumns: ColumnsType<GroupedContract> = [
    ...activeColumns.filter((column) => column.key !== "remaining_contracts"),
    {
      title: "结果",
      dataIndex: "status",
      key: "result",
      width: 70,
      render: (v: string, record) => {
        const hasCloseDetails = v === "closed" || record.close_details != null
          || record.children?.some(child => child.close_details != null || child.status === "closed");
        const label = hasCloseDetails ? "已平仓" : v === "assigned" ? "被执行" : v === "expired" ? "已到期" : "未知";
        const color = hasCloseDetails ? "blue" : v === "assigned" ? "red" : v === "expired" ? "green" : undefined;
        const tag = <Tag color={color}>{label}</Tag>;
        if (hasCloseDetails) {
          const expanded = expandedCompletedRowKeys.includes(getOptionContractRowKey(record));
          return (
            <Button
              type="link"
              size="small"
              style={{ padding: 0, height: "auto", border: 0 }}
              aria-expanded={expanded}
              title="查看平仓记录及损益"
              onClick={(event) => {
                event.stopPropagation();
                toggleCompletedRow(record);
              }}
            >
              {tag}
            </Button>
          );
        }
        return tag;
      },
    },
  ];

  const optionReviewCurrency = allHistoryReviewReady
    ? optionReviewReport!.currency
    : selectedAccountCurrency || "USD";
  const formatOptionReviewCurrency = (value: number) =>
    formatMoney(value, optionReviewCurrency);

  const renderCompletedTable = (rows: GroupedContract[]) => (
    <Table<GroupedContract>
      dataSource={rows}
      columns={expiredColumns}
      rowKey={getOptionContractRowKey}
      size="small"
      pagination={false}
      expandable={{
        // Grouped openings use a nested table so each opening can expand its own closes.
        childrenColumnName: "openingRecords",
        expandedRowKeys: expandedCompletedRowKeys,
        onExpandedRowsChange: (keys) => setExpandedCompletedRowKeys(keys.map(String)),
        rowExpandable: (record) => !!record.children?.length || record.status === "closed" || record.close_details != null,
        expandedRowRender: (record) => record.children?.length
          ? renderCompletedTable(record.children.map((child) => ({ ...child, key: child.id })))
          : (
            <ClosedOptionDetails
              details={record.close_details}
              openAmount={record.open_amount}
              currency={selectedAccountCurrency || "USD"}
            />
          ),
        expandIcon: ({ expanded, onExpand, record }) => record.children ? (
          expanded ? (
            <MinusOutlined
              onClick={(event) => onExpand(record, event)}
              style={{ cursor: "pointer", marginRight: 8 }}
            />
          ) : (
            <PlusOutlined
              onClick={(event) => onExpand(record, event)}
              style={{ cursor: "pointer", marginRight: 8 }}
            />
          )
        ) : (
          <span style={{ marginRight: 8, width: 14, display: "inline-block" }} />
        ),
      }}
    />
  );

  const activeSummaryColumns: ColumnsType<ActiveUnderlyingSummary> = [
    {
      title: "标的",
      dataIndex: "underlying",
      key: "underlying",
      fixed: "left",
      width: 80,
      render: (value: string) => <Tag color="blue">{value}</Tag>,
    },
    {
      title: "累计净权利金",
      dataIndex: "netPremium",
      key: "netPremium",
      align: "right",
      width: 130,
      render: (value: number | null) =>
        allHistoryReviewReady && value != null ? (
          <Text type={value < 0 ? "danger" : "success"}>
            {formatOptionReviewCurrency(value)}
          </Text>
        ) : (
          "—"
        ),
    },
    {
      title: "总合约数（记录）",
      dataIndex: "totalRecords",
      key: "totalRecords",
      align: "right",
      width: 125,
    },
    {
      title: "Put / Call（未平仓）",
      key: "optionMix",
      align: "right",
      width: 125,
      render: (_: unknown, row) =>
        `${row.putContracts} / ${row.callContracts}`,
    },
    {
      title: "平均净权利金/记录",
      dataIndex: "averageNetPremiumPerRecord",
      key: "averageNetPremiumPerRecord",
      align: "right",
      width: 145,
      render: (value: number | null) =>
        allHistoryReviewReady && value != null
          ? formatOptionReviewCurrency(value)
          : "—",
    },
    {
      title: "下一到期日",
      dataIndex: "nextExpiryDate",
      key: "nextExpiryDate",
      width: 110,
      render: (value: string | null) => value ?? "—",
    },
    {
      title: "30天内到期记录",
      dataIndex: "expiringWithin30Days",
      key: "expiringWithin30Days",
      align: "right",
      width: 125,
      render: (value: number) =>
        value > 0 ? <Text type="warning">{value}</Text> : value,
    },
  ];

  const expiredSummaryColumns: ColumnsType<ExpiredUnderlyingSummary> = [
    {
      title: "标的",
      dataIndex: "underlying",
      key: "underlying",
      fixed: "left",
      width: 80,
      render: (value: string) => <Tag color="blue">{value}</Tag>,
    },
    {
      title: "累计净权利金",
      dataIndex: "netPremium",
      key: "netPremium",
      align: "right",
      width: 120,
      render: (value: number | null) =>
        allHistoryReviewReady && value != null ? (
          <Text type={value < 0 ? "danger" : "success"}>
            {formatOptionReviewCurrency(value)}
          </Text>
        ) : (
          "—"
        ),
    },
    {
      title: "总合约数",
      dataIndex: "totalRecords",
      key: "totalRecords",
      align: "right",
      width: 90,
    },
    {
      title: "被执行合约",
      dataIndex: "assignedRecords",
      key: "assignedRecords",
      align: "right",
      width: 90,
    },
    {
      title: "到期作废合约",
      dataIndex: "expiredRecords",
      key: "expiredRecords",
      align: "right",
      width: 90,
    },
    {
      title: "执行比例",
      dataIndex: "assignmentRatio",
      key: "assignmentRatio",
      align: "right",
      width: 85,
      render: (value: number) => `${(value * 100).toFixed(1)}%`,
    },
    {
      title: "Put / Call",
      key: "optionMix",
      align: "right",
      width: 110,
      render: (_: unknown, row) => `${row.putQuantity} / ${row.callQuantity}`,
    },
    {
      title: "平均净权利金/记录",
      dataIndex: "averageNetPremiumPerRecord",
      key: "averageNetPremiumPerRecord",
      align: "right",
      width: 120,
      render: (value: number | null) =>
        allHistoryReviewReady && value != null
          ? formatOptionReviewCurrency(value)
          : "—",
    },
    {
      title: "最近完成日",
      dataIndex: "latestCompletedAt",
      key: "latestCompletedAt",
      width: 115,
      render: (value: string | null) => value?.substring(0, 10) ?? "—",
    },
  ];

  // Render active tab content with simulation
  const renderActiveTab = () => (
    <div>
      <style>{`
        .active-option-selected-row > td {
          background: color-mix(in srgb, var(--color-info) 12%, transparent) !important;
        }
        .active-option-table th,
        .active-option-table td {
          white-space: nowrap;
        }
      `}</style>

      <Row gutter={[16, 16]} style={{ marginBottom: 24 }}>
        <Col xs={24} sm={12} lg={6}>
          <StatCard
            title="累计权利金"
            value={activePremiumStats.total.toFixed(0)}
            prefix="$"
            valueStyle={{ color: "var(--color-success)" }}
          />
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <StatCard
            title="最近90天权利金"
            value={activePremiumStats.last90.toFixed(0)}
            prefix="$"
            valueStyle={{ color: "var(--color-success)" }}
          />
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <StatCard
            title="最近60天权利金"
            value={activePremiumStats.last60.toFixed(0)}
            prefix="$"
            valueStyle={{ color: "var(--color-success)" }}
          />
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <StatCard
            title="最近30天权利金"
            value={activePremiumStats.last30.toFixed(0)}
            prefix="$"
            valueStyle={{ color: "var(--color-success)" }}
          />
        </Col>
      </Row>

      {allHistoryReviewRequestMatches && optionReviewError ? (
        <Alert
          type="warning"
          showIcon
          title="净权利金数据加载失败"
          description={optionReviewError}
          style={{ marginBottom: 16 }}
        />
      ) : null}

      <Card title="个股期权汇总" style={{ overflow: "hidden", marginBottom: 16 }}>
        <Table<ActiveUnderlyingSummary>
          className="active-option-table"
          dataSource={activeSummaryRows}
          columns={activeSummaryColumns}
          rowKey="underlying"
          size="small"
          pagination={false}
          loading={
            optionContractsLoading ||
            (allHistoryReviewRequestMatches && optionReviewLoading)
          }
          scroll={{ x: "max-content" }}
          rowClassName={(row) =>
            row.underlying === selectedActiveUnderlying
              ? "active-option-selected-row"
              : ""
          }
          onRow={(row) => ({
            onClick: () => {
              activeUnderlyingSelectedByUserRef.current = true;
              setSelectedActiveUnderlying(row.underlying);
            },
            style: { cursor: "pointer" },
          })}
        />
      </Card>

      {selectedActiveUnderlying ? (
        <Card
          title={`${selectedActiveUnderlying} 进行中期权记录`}
          style={{ marginBottom: 24 }}
        >
          <div ref={activeRecordsRef}>
            <Table
              className="active-option-table"
              dataSource={selectedActiveContracts}
              columns={activeColumns}
              rowKey={getOptionContractRowKey}
              size="small"
              pagination={false}
              expandable={{
                childrenColumnName: "children",
                expandIcon: ({ expanded, onExpand, record }) =>
                  record.children ? (
                    expanded ? (
                      <MinusOutlined
                        onClick={(event) => onExpand(record, event)}
                        style={{ cursor: "pointer", marginRight: 8 }}
                      />
                    ) : (
                      <PlusOutlined
                        onClick={(event) => onExpand(record, event)}
                        style={{ cursor: "pointer", marginRight: 8 }}
                      />
                    )
                  ) : (
                    <span
                      style={{ marginRight: 8, width: 14, display: "inline-block" }}
                    />
                  ),
              }}
            />
          </div>
        </Card>
      ) : null}

      {activeUnderlyings.length > 0 && (
        <>
          <Card title="模拟计算 - 输入股票价格" size="small" style={{ marginBottom: 16 }}>
            <Row gutter={[12, 8]}>
              {activeUnderlyings.map((symbol) => (
                <Col key={symbol} flex="20%">
                  <Space>
                    <Text strong>{symbol}</Text>
                    <InputNumber
                      placeholder="输入价格"
                      prefix="$"
                      styles={{ prefix: { marginInlineEnd: 0 } }}
                      min={0}
                      step={1}
                      value={stockPrices[symbol] ?? null}
                      onChange={(v) => handlePriceChange(symbol, v)}
                      style={{ width: 100 }}
                    />
                  </Space>
                </Col>
              ))}
            </Row>
          </Card>

          {putSimulations.length > 0 && (
            <Card
              title={
                <Space>
                  <DollarOutlined />
                  <span>Sell Put - 现金需求</span>
                </Space>
              }
              size="small"
              style={{ marginBottom: 16 }}
            >
              {putSimulations.map((sim) => (
                <div key={sim.underlying} style={{ marginBottom: 16 }}>
                  <Title level={5}>{sim.underlying}</Title>
                  <Table
                    dataSource={sim.contracts}
                    rowKey="option_symbol"
                    size="small"
                    pagination={false}
                    columns={[
                      { title: "期权", dataIndex: "option_symbol", width: 220 },
                      {
                        title: "行权价",
                        dataIndex: "strike_price",
                        width: 100,
                        render: (v: number) => formatMoney(v, "USD", 2, { useGrouping: false }),
                      },
                      { title: "合约数", dataIndex: "contracts", width: 80 },
                      {
                        title: "是否被执行",
                        dataIndex: "would_be_assigned",
                        width: 100,
                        render: (v: boolean) =>
                          v ? (
                            <Tag color="red">是</Tag>
                          ) : (
                            <Tag color="green">否</Tag>
                          ),
                      },
                      {
                        title: "需要现金",
                        dataIndex: "cash_needed",
                        width: 140,
                        render: (v: number) => (
                          <Text type={v > 0 ? "danger" : undefined}>
                            ${v.toLocaleString()}
                          </Text>
                        ),
                      },
                    ]}
                  />
                  <div style={{ textAlign: "right", marginTop: 4 }}>
                    <Text strong>
                      小计: <Text type="danger">${sim.total_cash_needed.toLocaleString()}</Text>
                    </Text>
                  </div>
                </div>
              ))}
              <div
                style={{
                  textAlign: "right",
                  borderTop: "1px solid #f0f0f0",
                  paddingTop: 8,
                  marginTop: 8,
                }}
              >
                <Title level={5} style={{ margin: 0 }}>
                  总计需要现金:{" "}
                  <Text type="danger">
                    $
                    {putSimulations
                      .reduce((sum, s) => sum + s.total_cash_needed, 0)
                      .toLocaleString()}
                  </Text>
                </Title>
              </div>
            </Card>
          )}

          {callSimulations.length > 0 && (
            <Card
              title={
                <Space>
                  <StockOutlined />
                  <span>Sell Call - 正股需求</span>
                </Space>
              }
              size="small"
            >
              {callSimulations.map((sim) => (
                <div key={sim.underlying} style={{ marginBottom: 16 }}>
                  <Title level={5}>{sim.underlying}</Title>
                  <Table
                    dataSource={sim.contracts}
                    rowKey="option_symbol"
                    size="small"
                    pagination={false}
                    columns={[
                      { title: "期权", dataIndex: "option_symbol", width: 220 },
                      {
                        title: "行权价",
                        dataIndex: "strike_price",
                        width: 100,
                        render: (v: number) => formatMoney(v, "USD", 2, { useGrouping: false }),
                      },
                      { title: "合约数", dataIndex: "contracts", width: 80 },
                      {
                        title: "是否被执行",
                        dataIndex: "would_be_assigned",
                        width: 100,
                        render: (v: boolean) =>
                          v ? (
                            <Tag color="red">是</Tag>
                          ) : (
                            <Tag color="green">否</Tag>
                          ),
                      },
                      {
                        title: "需要正股",
                        dataIndex: "shares_needed",
                        width: 140,
                        render: (v: number) => (
                          <Text type={v > 0 ? "danger" : undefined}>
                            {v.toLocaleString()} 股
                          </Text>
                        ),
                      },
                    ]}
                  />
                  <div style={{ textAlign: "right", marginTop: 4 }}>
                    <Text strong>
                      小计:{" "}
                      <Text type="danger">
                        {sim.total_shares_needed.toLocaleString()} 股
                      </Text>
                    </Text>
                  </div>
                </div>
              ))}
            </Card>
          )}
        </>
      )}
    </div>
  );

  // Render expired tab content with underlying summary and selected details
  const renderExpiredTab = () => (
    <div>
      <style>{`
        .expired-option-selected-row > td {
          background: color-mix(in srgb, var(--color-info) 12%, transparent) !important;
        }
        .expired-option-table th,
        .expired-option-table td {
          white-space: nowrap;
        }
      `}</style>

      <Row gutter={[16, 16]} style={{ marginBottom: 24 }}>
        <Col xs={24} sm={12} lg={5}>
          <StatCard
            title="累计权利金"
            value={expiredTotalPremium.toFixed(0)}
            prefix="$"
            valueStyle={{ color: "var(--color-success)" }}
          />
        </Col>
        <Col xs={24} sm={12} lg={5}>
          <StatCard title="总合约数（记录）" value={expiredStats.total_contracts} />
        </Col>
        <Col xs={24} sm={12} lg={5}>
          <StatCard
            title="被执行合约"
            value={expiredStats.assigned_contracts}
            valueStyle={{ color: "var(--color-error)" }}
          />
        </Col>
        <Col xs={24} sm={12} lg={5}>
          <StatCard
            title="到期作废合约"
            value={expiredStats.expired_contracts}
            valueStyle={{ color: "var(--color-success)" }}
          />
        </Col>
        <Col xs={24} sm={12} lg={4}>
          <StatCard
            title="执行比例"
            value={(expiredStats.assignment_ratio * 100).toFixed(1)}
            suffix="%"
          />
        </Col>
      </Row>

      {allHistoryReviewRequestMatches && optionReviewError ? (
        <Alert
          type="warning"
          showIcon
          title="净权利金数据加载失败"
          description={optionReviewError}
          style={{ marginBottom: 16 }}
        />
      ) : null}

      <Card title="个股期权汇总" style={{ overflow: "hidden", marginBottom: 16 }}>
        <Table<ExpiredUnderlyingSummary>
          className="expired-option-table"
          dataSource={expiredSummaryRows}
          columns={expiredSummaryColumns}
          rowKey="underlying"
          size="small"
          pagination={false}
          loading={
            optionContractsLoading ||
            (allHistoryReviewRequestMatches && optionReviewLoading)
          }
          scroll={{ x: "max-content" }}
          rowClassName={(row) =>
            row.underlying === selectedExpiredUnderlying
              ? "expired-option-selected-row"
              : ""
          }
          onRow={(row) => ({
            onClick: () => {
              expiredUnderlyingSelectedByUserRef.current = true;
              setSelectedExpiredUnderlying(row.underlying);
            },
            style: { cursor: "pointer" },
          })}
        />
      </Card>

      {selectedExpiredUnderlying ? (
        <Card title={`${selectedExpiredUnderlying} 已完成期权记录`}>
          <div ref={completedRecordsRef}>
            {renderCompletedTable(selectedExpiredContracts)}
          </div>
        </Card>
      ) : null}
    </div>
  );

  return (
    <div>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: 16,
        }}
      >
        <Title level={3} style={{ margin: 0 }}>
          <FundOutlined style={{ color: "#722ed1" }} /> 期权管理
        </Title>
        <Space>
          <Select
            placeholder="选择证券账户"
            style={{ width: 200 }}
            value={selectedAccountId || undefined}
            onChange={(accountId) => {
              selectedAccountIdRef.current = accountId;
              setSelectedAccountId(accountId);
            }}
            options={accounts.map((a) => ({
              label: a.name,
              value: a.id,
            }))}
          />
          <OptionsCsvImport accountId={selectedAccountId} accountName={selectedAccountName} onImported={handleImported} />
          <Button
            icon={<DeleteOutlined />}
            danger
            disabled={!selectedAccountId || selectedAccountContracts.length === 0}
            onClick={openDeleteModal}
          >
            清除记录
          </Button>

          <Modal
            title="清除期权记录"
            open={deleteModalOpen}
            onOk={handleDelete}
            onCancel={() => {
              setDeleteModalOpen(false);
              setConfirmName("");
            }}
            okText="确认删除"
            cancelText="取消"
            okButtonProps={{
              danger: true,
              disabled: confirmName !== selectedAccountName,
            }}
            cancelButtonProps={{
              autoFocus: true,
            }}
          >
            <div style={{ marginBottom: 16 }}>
              <Text type="danger" strong>
                此操作将永久删除该账户的所有期权记录，不可恢复！
              </Text>
            </div>
            <div style={{ marginBottom: 8 }}>
              <Text>请输入账户名称以确认删除：</Text>
              <Text strong style={{ marginLeft: 4 }}>
                {selectedAccountName}
              </Text>
            </div>
            <Input
              value={confirmName}
              onChange={(e) => setConfirmName(e.target.value)}
              placeholder="请输入账户名称"
              onPressEnter={(e) => {
                if (confirmName === selectedAccountName) {
                  handleDelete();
                } else {
                  e.preventDefault();
                }
              }}
            />
          </Modal>
        </Space>
      </div>

      {!selectedAccountId && (
        <Alert
          title="请先选择证券账户"
          description="选择一个证券账户后，可以导入期权CSV记录并查看期权合约状态。"
          type="info"
          showIcon
        />
      )}

      {selectedAccountId && optionContractsError ? (
        <Alert
          title="期权记录加载失败"
          description={optionContractsError}
          type="error"
          showIcon
          style={{ marginBottom: 16 }}
        />
      ) : null}

      {selectedAccountId && (
        <Tabs
          activeKey={activeTab}
          onChange={setActiveTab}
          tabBarExtraContent={
            <Space size="large">
              {selectedAccountCurrency && (
                <Text type="secondary" style={{ fontSize: 13 }}>
                  货币单位：{selectedAccountCurrency}
                </Text>
              )}
              {latestTradeTime && (
                <Text type="secondary" style={{ fontSize: 13 }}>
                  最新交易时间：{latestTradeTime.substring(0, 10)}
                </Text>
              )}
            </Space>
          }
          items={[
            {
              key: "active",
              label: `进行中 (${activeContracts.length})`,
              children: renderActiveTab(),
            },
            {
              key: "expired",
              label: `已到期 (${expiredContracts.length})`,
              children: renderExpiredTab(),
            },
          ]}
        />
      )}
    </div>
  );
}
