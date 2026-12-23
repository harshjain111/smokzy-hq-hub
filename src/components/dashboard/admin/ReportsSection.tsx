import { useState } from "react";
import { FileSpreadsheet, Download, Building2, Users, Package } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { format, subDays, startOfMonth, endOfMonth, differenceInMinutes, eachDayOfInterval, parseISO } from "date-fns";
import { toast } from "sonner";
import { exportToXlsx } from "@/lib/exportXlsx";
import writeXlsxFile from "write-excel-file/browser";

type Cell = {
  value: string | number | null;
  fontWeight?: "bold";
  backgroundColor?: string;
  textColor?: string;
  align?: "center" | "right" | "left";
  type?: typeof String | typeof Number;
};

interface ReportType {
  id: string;
  title: string;
  description: string;
  icon: React.ReactNode;
}

const reports: ReportType[] = [
  {
    id: "sales",
    title: "Sales Report",
    description: "Day-wise sales breakdown by club or category",
    icon: <FileSpreadsheet className="h-5 w-5 text-primary" />,
  },
  {
    id: "club_comparison",
    title: "Club Comparison",
    description: "All clubs side-by-side, day-wise",
    icon: <Building2 className="h-5 w-5 text-primary" />,
  },
  {
    id: "attendance",
    title: "Attendance & Discipline",
    description: "Staff attendance grouped by session",
    icon: <Users className="h-5 w-5 text-primary" />,
  },
  {
    id: "stock_variance",
    title: "Stock Variance",
    description: "Expected vs actual consumption analysis",
    icon: <Package className="h-5 w-5 text-primary" />,
  },
];

const HEADER_BG = "#7C3AED";
const HEADER_COLOR = "#FFFFFF";
const TOTAL_BG = "#F3F0FF";

function headerCell(value: string): Cell {
  return { value, fontWeight: "bold", backgroundColor: HEADER_BG, textColor: HEADER_COLOR };
}

function totalCell(value: string | number, isNumber = false): Cell {
  return {
    value,
    fontWeight: "bold",
    backgroundColor: TOTAL_BG,
    ...(isNumber ? { type: Number } : {}),
  };
}

export const ReportsSection = () => {
  const [selectedReport, setSelectedReport] = useState<string | null>(null);
  const [dateRange, setDateRange] = useState<string>("thisMonth");
  const [startDate, setStartDate] = useState<string>(format(startOfMonth(new Date()), "yyyy-MM-dd"));
  const [endDate, setEndDate] = useState<string>(format(endOfMonth(new Date()), "yyyy-MM-dd"));
  const [clubFilter, setClubFilter] = useState<string>("all");
  const [venues, setVenues] = useState<{ id: string; name: string }[]>([]);
  const [generating, setGenerating] = useState(false);

  const fetchVenues = async () => {
    const { data } = await supabase.from("venues").select("id, name").order("name");
    if (data) setVenues(data);
  };

  const handleDateRangeChange = (value: string) => {
    setDateRange(value);
    const now = new Date();
    switch (value) {
      case "7days":
        setStartDate(format(subDays(now, 7), "yyyy-MM-dd"));
        setEndDate(format(now, "yyyy-MM-dd"));
        break;
      case "30days":
        setStartDate(format(subDays(now, 30), "yyyy-MM-dd"));
        setEndDate(format(now, "yyyy-MM-dd"));
        break;
      case "thisMonth":
        setStartDate(format(startOfMonth(now), "yyyy-MM-dd"));
        setEndDate(format(endOfMonth(now), "yyyy-MM-dd"));
        break;
    }
  };

  const generateSalesReport = async () => {
    let query = supabase
      .from("sales_reports")
      .select(`*, venue:venues(name), category:venue_hookah_categories(category_name)`)
      .gte("report_date", startDate)
      .lte("report_date", endDate)
      .order("report_date", { ascending: true });

    if (clubFilter !== "all") {
      query = query.eq("venue_id", clubFilter);
    }

    const { data: salesData } = await query;
    if (!salesData || salesData.length === 0) {
      toast.info("No sales data found for the selected filters");
      return;
    }

    const dates = eachDayOfInterval({
      start: parseISO(startDate),
      end: parseISO(endDate),
    });

    if (clubFilter !== "all") {
      // Single club: dates × categories
      const clubName = venues.find(v => v.id === clubFilter)?.name || "Club";
      const categorySet = new Set<string>();
      const salesMap = new Map<string, Map<string, number>>();

      salesData.forEach(s => {
        const cat = (s.category as { category_name: string })?.category_name || "Unknown";
        categorySet.add(cat);
        const dateKey = s.report_date;
        if (!salesMap.has(dateKey)) salesMap.set(dateKey, new Map());
        const dayMap = salesMap.get(dateKey)!;
        dayMap.set(cat, (dayMap.get(cat) || 0) + s.quantity_sold);
      });

      const categories = Array.from(categorySet).sort();

      // Build rows
      const rows: Cell[][] = [];

      // Title row
      rows.push([{ value: `Sales Report — ${clubName}`, fontWeight: "bold" }, ...categories.map(() => ({ value: null })), { value: null }]);
      rows.push([{ value: `${format(parseISO(startDate), "dd MMM yyyy")} to ${format(parseISO(endDate), "dd MMM yyyy")}` }, ...categories.map(() => ({ value: null })), { value: null }]);
      rows.push(categories.map(() => ({ value: null })).concat([{ value: null }, { value: null }]));

      // Header row
      rows.push([
        headerCell("Date"),
        ...categories.map(c => headerCell(c)),
        headerCell("TOTAL"),
      ]);

      // Data rows
      const columnTotals = new Map<string, number>();
      categories.forEach(c => columnTotals.set(c, 0));
      let grandTotal = 0;

      dates.forEach(date => {
        const dateKey = format(date, "yyyy-MM-dd");
        const dayMap = salesMap.get(dateKey);
        let dayTotal = 0;

        const row: Cell[] = [{ value: format(date, "dd MMM (EEE)") }];
        categories.forEach(cat => {
          const qty = dayMap?.get(cat) || 0;
          row.push({ value: qty, type: Number });
          columnTotals.set(cat, (columnTotals.get(cat) || 0) + qty);
          dayTotal += qty;
        });
        row.push({ value: dayTotal, type: Number, fontWeight: "bold" });
        grandTotal += dayTotal;
        rows.push(row);
      });

      // Total row
      rows.push([
        totalCell("TOTAL"),
        ...categories.map(c => totalCell(columnTotals.get(c) || 0, true)),
        totalCell(grandTotal, true),
      ]);

      const columns = [
        { width: 18 },
        ...categories.map(() => ({ width: 14 })),
        { width: 10 },
      ];

      await writeXlsxFile(rows as any, { columns }).toFile(`Sales_${clubName}_${startDate}_to_${endDate}.xlsx`);
    } else {
      // All clubs: dates × clubs
      const clubMap = new Map<string, string>(); // venue_id -> name
      const salesMap = new Map<string, Map<string, number>>(); // date -> (venueName -> qty)

      salesData.forEach(s => {
        const venueName = (s.venue as { name: string })?.name || "Unknown";
        clubMap.set(s.venue_id, venueName);
        const dateKey = s.report_date;
        if (!salesMap.has(dateKey)) salesMap.set(dateKey, new Map());
        const dayMap = salesMap.get(dateKey)!;
        dayMap.set(venueName, (dayMap.get(venueName) || 0) + s.quantity_sold);
      });

      const clubNames = Array.from(new Set(clubMap.values())).sort();

      const rows: Cell[][] = [];
      rows.push([{ value: "Sales Report — All Clubs", fontWeight: "bold" }, ...clubNames.map(() => ({ value: null })), { value: null }]);
      rows.push([{ value: `${format(parseISO(startDate), "dd MMM yyyy")} to ${format(parseISO(endDate), "dd MMM yyyy")}` }, ...clubNames.map(() => ({ value: null })), { value: null }]);
      rows.push(clubNames.map(() => ({ value: null })).concat([{ value: null }, { value: null }]));

      rows.push([
        headerCell("Date"),
        ...clubNames.map(c => headerCell(c)),
        headerCell("TOTAL"),
      ]);

      const columnTotals = new Map<string, number>();
      clubNames.forEach(c => columnTotals.set(c, 0));
      let grandTotal = 0;

      dates.forEach(date => {
        const dateKey = format(date, "yyyy-MM-dd");
        const dayMap = salesMap.get(dateKey);
        let dayTotal = 0;

        const row: Cell[] = [{ value: format(date, "dd MMM (EEE)") }];
        clubNames.forEach(club => {
          const qty = dayMap?.get(club) || 0;
          row.push({ value: qty, type: Number });
          columnTotals.set(club, (columnTotals.get(club) || 0) + qty);
          dayTotal += qty;
        });
        row.push({ value: dayTotal, type: Number, fontWeight: "bold" });
        grandTotal += dayTotal;
        rows.push(row);
      });

      rows.push([
        totalCell("TOTAL"),
        ...clubNames.map(c => totalCell(columnTotals.get(c) || 0, true)),
        totalCell(grandTotal, true),
      ]);

      const columns = [
        { width: 18 },
        ...clubNames.map(() => ({ width: 14 })),
        { width: 10 },
      ];

      await writeXlsxFile(rows as any, { columns }).toFile(`Sales_All_Clubs_${startDate}_to_${endDate}.xlsx`);
    }
  };

  const generateClubComparison = async () => {
    const { data: salesData } = await supabase
      .from("sales_reports")
      .select(`*, venue:venues(name)`)
      .gte("report_date", startDate)
      .lte("report_date", endDate)
      .order("report_date", { ascending: true });

    if (!salesData || salesData.length === 0) {
      toast.info("No sales data found for the selected period");
      return;
    }

    const dates = eachDayOfInterval({
      start: parseISO(startDate),
      end: parseISO(endDate),
    });

    // Build pivot: date -> club -> qty
    const clubNamesSet = new Set<string>();
    const salesMap = new Map<string, Map<string, number>>();

    salesData.forEach(s => {
      const venueName = (s.venue as { name: string })?.name || "Unknown";
      clubNamesSet.add(venueName);
      const dateKey = s.report_date;
      if (!salesMap.has(dateKey)) salesMap.set(dateKey, new Map());
      const dayMap = salesMap.get(dateKey)!;
      dayMap.set(venueName, (dayMap.get(venueName) || 0) + s.quantity_sold);
    });

    // Sort clubs by total sales descending
    const clubTotalsForSort = new Map<string, number>();
    clubNamesSet.forEach(c => clubTotalsForSort.set(c, 0));
    salesData.forEach(s => {
      const name = (s.venue as { name: string })?.name || "Unknown";
      clubTotalsForSort.set(name, (clubTotalsForSort.get(name) || 0) + s.quantity_sold);
    });
    const clubNames = Array.from(clubNamesSet).sort(
      (a, b) => (clubTotalsForSort.get(b) || 0) - (clubTotalsForSort.get(a) || 0)
    );

    // === Sheet 1: Day-wise ===
    const dayRows: Cell[][] = [];
    dayRows.push([{ value: "Club Comparison — Day-wise", fontWeight: "bold" }, ...clubNames.map(() => ({ value: null })), { value: null }]);
    dayRows.push([{ value: `${format(parseISO(startDate), "dd MMM yyyy")} to ${format(parseISO(endDate), "dd MMM yyyy")}` }, ...clubNames.map(() => ({ value: null })), { value: null }]);
    dayRows.push(clubNames.map(() => ({ value: null })).concat([{ value: null }, { value: null }]));

    dayRows.push([
      headerCell("Date"),
      ...clubNames.map(c => headerCell(c)),
      headerCell("TOTAL"),
    ]);

    const columnTotals = new Map<string, number>();
    clubNames.forEach(c => columnTotals.set(c, 0));
    let grandTotal = 0;

    dates.forEach(date => {
      const dateKey = format(date, "yyyy-MM-dd");
      const dayMap = salesMap.get(dateKey);
      let dayTotal = 0;

      const row: Cell[] = [{ value: format(date, "dd MMM (EEE)") }];
      clubNames.forEach(club => {
        const qty = dayMap?.get(club) || 0;
        row.push({ value: qty, type: Number });
        columnTotals.set(club, (columnTotals.get(club) || 0) + qty);
        dayTotal += qty;
      });
      row.push({ value: dayTotal, type: Number, fontWeight: "bold" });
      grandTotal += dayTotal;
      dayRows.push(row);
    });

    dayRows.push([
      totalCell("TOTAL"),
      ...clubNames.map(c => totalCell(columnTotals.get(c) || 0, true)),
      totalCell(grandTotal, true),
    ]);

    // === Sheet 2: Weekly summary ===
    const weekMap = new Map<string, Map<string, number>>();
    dates.forEach(date => {
      const weekLabel = `Week ${Math.ceil(date.getDate() / 7)} (${format(date, "dd MMM")} wk)`;
      const weekKey = `W${Math.ceil(date.getDate() / 7)}`;
      const dateKey = format(date, "yyyy-MM-dd");
      const dayMap = salesMap.get(dateKey);

      if (!weekMap.has(weekKey)) weekMap.set(weekKey, new Map());
      const wMap = weekMap.get(weekKey)!;
      if (!wMap.has("__label")) wMap.set("__label", 0);

      clubNames.forEach(club => {
        const qty = dayMap?.get(club) || 0;
        wMap.set(club, (wMap.get(club) || 0) + qty);
      });
    });

    // Build week labels properly
    const weekLabels: string[] = [];
    const weekKeys = Array.from(weekMap.keys()).sort();
    weekKeys.forEach((wk, i) => {
      weekLabels.push(`Week ${i + 1}`);
    });

    const weekRows: Cell[][] = [];
    weekRows.push([{ value: "Club Comparison — Weekly Summary", fontWeight: "bold" }, ...clubNames.map(() => ({ value: null })), { value: null }]);
    weekRows.push([{ value: `${format(parseISO(startDate), "dd MMM yyyy")} to ${format(parseISO(endDate), "dd MMM yyyy")}` }, ...clubNames.map(() => ({ value: null })), { value: null }]);
    weekRows.push(clubNames.map(() => ({ value: null })).concat([{ value: null }, { value: null }]));

    weekRows.push([
      headerCell("Week"),
      ...clubNames.map(c => headerCell(c)),
      headerCell("TOTAL"),
    ]);

    const weekColTotals = new Map<string, number>();
    clubNames.forEach(c => weekColTotals.set(c, 0));
    let weekGrandTotal = 0;

    weekKeys.forEach((wk, i) => {
      const wMap = weekMap.get(wk)!;
      let weekTotal = 0;
      const row: Cell[] = [{ value: weekLabels[i] }];
      clubNames.forEach(club => {
        const qty = wMap.get(club) || 0;
        row.push({ value: qty, type: Number });
        weekColTotals.set(club, (weekColTotals.get(club) || 0) + qty);
        weekTotal += qty;
      });
      row.push({ value: weekTotal, type: Number, fontWeight: "bold" });
      weekGrandTotal += weekTotal;
      weekRows.push(row);
    });

    weekRows.push([
      totalCell("TOTAL"),
      ...clubNames.map(c => totalCell(weekColTotals.get(c) || 0, true)),
      totalCell(weekGrandTotal, true),
    ]);

    const columns = [
      { width: 18 },
      ...clubNames.map(() => ({ width: 14 })),
      { width: 10 },
    ];

    await writeXlsxFile([
      { data: dayRows as any, sheet: "Day-wise", columns },
      { data: weekRows as any, sheet: "Weekly Summary", columns },
    ] as any).toFile(`Club_Comparison_${startDate}_to_${endDate}.xlsx`);
  };

  const generateReport = async () => {
    setGenerating(true);
    try {
      switch (selectedReport) {
        case "sales": {
          await generateSalesReport();
          break;
        }

        case "club_comparison": {
          await generateClubComparison();
          break;
        }

        case "attendance": {
          // SESSION-BASED ATTENDANCE REPORT
          let sessionQuery = supabase
            .from("club_sessions")
            .select("id, venue_id, session_date, started_at, closed_at, status")
            .gte("session_date", startDate)
            .lte("session_date", endDate)
            .order("session_date", { ascending: false });

          if (clubFilter !== "all") {
            sessionQuery = sessionQuery.eq("venue_id", clubFilter);
          }

          const { data: sessions } = await sessionQuery;

          if (!sessions || sessions.length === 0) {
            toast.info("No sessions found for the selected date range");
            setGenerating(false);
            return;
          }

          const sessionIds = sessions.map(s => s.id);
          const venueIds = [...new Set(sessions.map(s => s.venue_id))];

          const { data: venueData } = await supabase
            .from("venues")
            .select("id, name")
            .in("id", venueIds);

          const venueMap: Record<string, string> = {};
          venueData?.forEach(v => { venueMap[v.id] = v.name; });

          const { data: attendanceData } = await supabase
            .from("staff_attendance_blocks")
            .select("*")
            .in("session_id", sessionIds);

          const userIds = [...new Set(attendanceData?.map(a => a.user_id) || [])];
          const { data: profiles } = await supabase
            .from("profiles")
            .select("id, full_name")
            .in("id", userIds.length > 0 ? userIds : ['00000000-0000-0000-0000-000000000000']);

          const profileMap: Record<string, string> = {};
          profiles?.forEach(p => { profileMap[p.id] = p.full_name; });

          const { data: breaks } = await supabase
            .from("staff_breaks")
            .select("*")
            .in("session_id", sessionIds);

          const sessionMap: Record<string, { session_date: string; venue_id: string }> = {};
          sessions.forEach(s => {
            sessionMap[s.id] = { session_date: s.session_date, venue_id: s.venue_id };
          });

          const data = (attendanceData || []).map(a => {
            const sessionInfo = sessionMap[a.session_id];
            const blockBreaks = breaks?.filter(b => b.attendance_block_id === a.id) || [];
            const totalBreakMinutes = blockBreaks.reduce((sum, b) => sum + (b.duration_minutes || 0), 0);

            const checkIn = new Date(a.check_in_time);
            const checkOut = a.check_out_time ? new Date(a.check_out_time) : null;
            const totalMinutes = checkOut ? differenceInMinutes(checkOut, checkIn) - totalBreakMinutes : 0;
            const totalHours = Math.round((totalMinutes / 60) * 10) / 10;

            return {
              "Session Date": sessionInfo?.session_date || "Unknown",
              "Club": venueMap[sessionInfo?.venue_id] || "Unknown",
              "Staff": profileMap[a.user_id] || "Unknown",
              "Check In": format(checkIn, "yyyy-MM-dd HH:mm"),
              "Check Out": checkOut ? format(checkOut, "yyyy-MM-dd HH:mm") : "Active/Missed",
              "Break (min)": totalBreakMinutes,
              "Total Hours": checkOut ? totalHours : "-",
              "Crosses Midnight": checkOut && checkIn.getDate() !== checkOut.getDate() ? "Yes" : "No",
            };
          });

          data.sort((a, b) =>
            new Date(b["Session Date"] as string).getTime() - new Date(a["Session Date"] as string).getTime()
          );

          if (data.length === 0) {
            toast.info("No attendance data found");
            setGenerating(false);
            return;
          }

          await exportToXlsx(data, `Attendance_${startDate}_to_${endDate}.xlsx`, "Attendance");
          break;
        }

        case "stock_variance": {
          let query = supabase
            .from("stock")
            .select(`*, venue:venues(name)`);

          if (clubFilter !== "all") {
            query = query.eq("venue_id", clubFilter);
          }

          const { data: stockData } = await query;
          const data = (stockData || []).map(s => ({
            Club: (s.venue as { name: string })?.name || "Unknown",
            Item: s.item_name,
            Category: s.category,
            Quantity: s.quantity,
            Unit: s.unit,
            "Low Stock Threshold": s.low_stock_threshold,
            Status: s.quantity <= s.low_stock_threshold ? "Low Stock" : "OK",
          }));

          if (data.length === 0) {
            toast.info("No stock data found");
            setGenerating(false);
            return;
          }

          await exportToXlsx(data, `Stock_Report_${format(new Date(), "yyyy-MM-dd")}.xlsx`, "Stock");
          break;
        }
      }

      toast.success("Report downloaded successfully");
    } catch (error) {
      console.error("Error generating report:", error);
      toast.error("Failed to generate report");
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="space-y-3">
      {reports.map((report) => (
        <Dialog
          key={report.id}
          onOpenChange={(open) => {
            if (open) {
              setSelectedReport(report.id);
              fetchVenues();
            }
          }}
        >
          <DialogTrigger asChild>
            <Button
              variant="outline"
              className="w-full justify-start gap-3 h-auto py-4 px-4 min-h-[64px] rounded-xl border-border/60 hover:bg-muted/50 active:scale-[0.98] transition-all overflow-hidden"
            >
              <div className="p-2 rounded-lg bg-primary/10 shrink-0">
                {report.icon}
              </div>
              <div className="text-left flex-1 min-w-0 overflow-hidden">
                <div className="font-medium text-sm truncate">{report.title}</div>
                <div className="text-xs text-muted-foreground truncate">{report.description}</div>
              </div>
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-3 text-base">
                <div className="p-2 rounded-lg bg-primary/10 shrink-0">
                  {report.icon}
                </div>
                {report.title}
              </DialogTitle>
            </DialogHeader>

            <div className="space-y-4 py-2">
              <div className="space-y-2">
                <Label className="text-sm font-medium">Date Range</Label>
                <Select value={dateRange} onValueChange={handleDateRangeChange}>
                  <SelectTrigger className="h-12">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="bg-popover z-50">
                    <SelectItem value="7days">Last 7 Days</SelectItem>
                    <SelectItem value="30days">Last 30 Days</SelectItem>
                    <SelectItem value="thisMonth">This Month</SelectItem>
                    <SelectItem value="custom">Custom Range</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {dateRange === "custom" && (
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label className="text-xs font-medium">Start Date</Label>
                    <Input
                      type="date"
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value)}
                      className="h-12"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-medium">End Date</Label>
                    <Input
                      type="date"
                      value={endDate}
                      onChange={(e) => setEndDate(e.target.value)}
                      className="h-12"
                    />
                  </div>
                </div>
              )}

              {selectedReport !== "stock_variance" && selectedReport !== "club_comparison" && (
                <div className="space-y-2">
                  <Label className="text-sm font-medium">Club Filter</Label>
                  <Select value={clubFilter} onValueChange={setClubFilter}>
                    <SelectTrigger className="h-12">
                      <SelectValue placeholder="All Clubs" />
                    </SelectTrigger>
                    <SelectContent className="bg-popover z-50">
                      <SelectItem value="all">All Clubs</SelectItem>
                      {venues.map((venue) => (
                        <SelectItem key={venue.id} value={venue.id}>
                          {venue.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

              <Button
                onClick={generateReport}
                disabled={generating}
                className="w-full h-12 text-base font-medium mt-2"
              >
                <Download className="h-5 w-5 mr-2" />
                {generating ? "Generating..." : "Download Excel"}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      ))}
    </div>
  );
};
