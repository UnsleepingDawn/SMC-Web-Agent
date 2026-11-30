"use client";

import { useCallback, useEffect, useMemo, useRef, useState, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { Download, Loader2 } from "lucide-react";
import { AttendanceBarChart } from "@/components/attendance/AttendanceBarChart";
import { ScheduleWeekGrid } from "@/components/attendance/ScheduleWeekGrid";
import { EmptyState } from "@/components/common/EmptyState";
import { MissedBarChart } from "@/components/common/MissedBarChart";
import { PageHeader } from "@/components/common/PageHeader";
import { SyncPanel } from "@/components/sync/SyncPanel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { Toggle } from "@/components/ui/toggle";
import { useAttendance } from "@/hooks/useAttendance";
import { useCurrentSemester } from "@/hooks/useCurrentSemester";
import { useSeminarMissed } from "@/hooks/useSeminarMissed";
import { exportDailyAttendance, getSemesters, setSeminarManual } from "@/lib/api";
import { defaultStatsWeek } from "@/lib/dashboardWeek";
import { parseNameList } from "@/lib/nameList";
import { Semester, WEEKDAY_NAMES } from "@/lib/schema";
import { readSeminarView, writeSeminarView, type SeminarView } from "@/lib/seminarView";
import { toast } from "sonner";

function statusClass(status: string): string {
	if (status === "正常") return "text-emerald-600 dark:text-emerald-400";
	if (status === "缺卡") return "text-rose-600 dark:text-rose-400";
	if (status === "迟到") return "text-amber-600 dark:text-amber-400";
	if (status === "上课") return "text-blue-600 dark:text-blue-400";
	return "text-muted-foreground";
}

/** Tabs reachable from other pages via `?tab=`; anything else falls back to 日常考勤. */
const ATTENDANCE_TABS = ["daily", "seminar", "leave", "schedule"] as const;

function AttendancePageContent() {
	const searchParams = useSearchParams();
	const requestedTab = searchParams.get("tab");
	const initialTab = ATTENDANCE_TABS.find((tab) => tab === requestedTab) ?? "daily";
	const { semester, currentWeek } = useCurrentSemester();
	const [semesters, setSemesters] = useState<Semester[]>([]);
	const [week, setWeek] = useState<number | null>(null);
	const defaultWeek = defaultStatsWeek(currentWeek);
	const activeWeek = week ?? defaultWeek ?? 0;
	const { daily, seminar, group, leaves, schedule, isLoading, error, refetch } = useAttendance(
		semester?.id,
		activeWeek,
	);
	const {
		summary: missed,
		isLoading: isMissedLoading,
		refetch: refetchMissed,
	} = useSeminarMissed(semester?.id, activeWeek);

	const handleSyncCompleted = useCallback(async () => {
		await Promise.all([refetch(), refetchMissed()]);
	}, [refetch, refetchMissed]);

	const [rosterText, setRosterText] = useState("");
	const [leaveText, setLeaveText] = useState("");
	// Parsed once per keystroke so the buttons, the counts and the submit all
	// agree on what the pasted text means.
	const rosterNames = useMemo(() => parseNameList(rosterText), [rosterText]);
	const leaveNames = useMemo(() => parseNameList(leaveText), [leaveText]);
	const [seminarView, setSeminarView] = useState<SeminarView>("override");
	const [isSubmitting, setIsSubmitting] = useState(false);
	const [isLeaveSubmitting, setIsLeaveSubmitting] = useState(false);
	const [isExporting, setIsExporting] = useState(false);
	const [onlyAbsent3, setOnlyAbsent3] = useState(true);

	// The chosen roster is a per-week display preference, restored when the
	// semester or week changes and remembered after the user flips it.
	useEffect(() => {
		if (!semester) return;
		setSeminarView(readSeminarView(semester.id, activeWeek) ?? "override");
	}, [semester, activeWeek]);

	const switchSeminarView = (nextView: SeminarView) => {
		setSeminarView(nextView);
		if (semester) writeSeminarView(semester.id, activeWeek, nextView);
	};

	// The two textareas hold this week's manual overwrite and nothing else.
	// Switching weeks clears them immediately, so the previous week's names can
	// never be read as this week's roster; the effect below refills them from
	// that week's own override once its data arrives.
	const prefilledKey = useRef("");
	useEffect(() => {
		prefilledKey.current = "";
		setRosterText("");
		setLeaveText("");
	}, [semester?.id, activeWeek]);

	// Refill only from the saved manual lists. A week without an override has
	// nothing to remember, so the fields stay empty instead of echoing the
	// clock-in roster back as if the user had typed it.
	useEffect(() => {
		if (!semester || !seminar || seminar.week !== activeWeek) return;
		const key = `${semester.id}:${seminar.week}`;
		if (prefilledKey.current === key) return;
		prefilledKey.current = key;
		setRosterText(seminar.manual_attended.join("\n"));
		setLeaveText(seminar.manual_leave.join("\n"));
	}, [semester, seminar, activeWeek]);

	useEffect(() => {
		getSemesters()
			.then((response) => setSemesters(response.semesters))
			.catch(() => setSemesters([]));
	}, []);

	/** Chart-only view: the detail table below stays unaffected by this filter. */
	const chartData = useMemo(
		() => (daily?.chart ?? []).filter((item) => !onlyAbsent3 || item.absent >= 3),
		[daily, onlyAbsent3],
	);

	const scheduleByMember = useMemo(() => {
		const map = new Map<string, Record<number, string[]>>();
		schedule.forEach((entry) => {
			const days = map.get(entry.member_name) ?? {};
			const label = `${entry.period}${entry.section}`;
			days[entry.weekday] = [...(days[entry.weekday] ?? []), label];
			map.set(entry.member_name, days);
		});
		return map;
	}, [schedule]);

	const handleExport = async () => {
		if (!semester) return;
		setIsExporting(true);
		try {
			const response = await exportDailyAttendance(semester.id, activeWeek);
			window.open(response.file_url, "_blank");
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "导出失败。");
		} finally {
			setIsExporting(false);
		}
	};

	const handleOverwrite = async () => {
		if (!semester) return;
		if (rosterNames.length === 0) {
			toast.error("请粘贴实际到场名单。");
			return;
		}
		setIsSubmitting(true);
		try {
			const response = await setSeminarManual({
				semester_id: semester.id,
				week: activeWeek,
				observed_names: rosterNames,
			});
			toast.success(`已按该列表覆写为 ${response.count} 人到场。`);
			switchSeminarView("override");
			// The absence chart is aggregated from the same rows, so refreshing
			// only the roster would leave the chart showing the old count.
			await Promise.all([refetch(), refetchMissed()]);
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "覆写到场名单失败。");
		} finally {
			setIsSubmitting(false);
		}
	};

	const handleOverwriteLeave = async () => {
		if (!semester) return;
		if (leaveNames.length === 0) {
			toast.error("请粘贴实际请假名单。");
			return;
		}
		setIsLeaveSubmitting(true);
		try {
			const response = await setSeminarManual({
				semester_id: semester.id,
				week: activeWeek,
				leave_names: leaveNames,
			});
			toast.success(`已按该列表覆写为 ${response.leave_count} 人请假。`);
			// Leave weeks are exempt from the absence count, so the chart has to
			// follow the overwrite too.
			await Promise.all([refetch(), refetchMissed()]);
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "覆写请假名单失败。");
		} finally {
			setIsLeaveSubmitting(false);
		}
	};

	// Without an override the effective roster already is the clock-in list, so
	// the page always falls back to it and the badge stays truthful.
	const effectiveView: SeminarView = seminar?.has_override ? seminarView : "flow";
	const showingFlow = effectiveView === "flow";
	const displayedAttended = showingFlow
		? seminar?.flow_attended ?? []
		: seminar?.attended ?? [];
	const displayedAbsent = showingFlow
		? seminar?.flow_absent ?? []
		: seminar?.absent ?? [];

	if (!semester) {
		return (
			<div className="mx-auto w-full max-w-5xl space-y-6 px-6 py-8">
				<PageHeader title="考勤统计" />
				<EmptyState title="还没有配置学期" description="请先在设置页创建学期。" />
			</div>
		);
	}

	return (
		<div className="mx-auto w-full max-w-5xl space-y-6 px-6 py-8">
			<PageHeader
				title="考勤统计"
				description="日常打卡、组会出勤、请假与课表，均来自飞书同步。"
				actions={
					<div className="flex items-center gap-2">
						<Label htmlFor="attendance-week" className="text-sm whitespace-nowrap">
							周次
						</Label>
						<Input
							id="attendance-week"
							type="number"
							min={1}
							value={activeWeek}
							onChange={(event) => setWeek(Number(event.target.value))}
							className="w-24"
						/>
					</div>
				}
			/>

			{error ? <p className="text-sm text-destructive">{error.message}</p> : null}

			<SyncPanel
				semesters={semesters}
				defaultSemesterId={semester.id}
				defaultWeek={defaultWeek}
				tasks={[
					"attendance_group",
					"daily_attendance",
					"seminar_attendance",
					"seminar_leaves",
					"schedule",
				]}
				defaultTask="daily_attendance"
				allowSyncAll
				onCompleted={handleSyncCompleted}
			/>

			<Card>
				<CardHeader>
					<CardTitle>考勤组</CardTitle>
					<CardDescription>
						{group
							? `${group.group_name}（${group.members.length} 人）`
							: "还没有同步考勤组，可在上方同步。"}
					</CardDescription>
				</CardHeader>
			</Card>

			{isLoading ? (
				<div className="flex items-center gap-2 text-sm text-muted-foreground">
					<Loader2 className="h-4 w-4 animate-spin" />
					正在加载考勤数据...
				</div>
			) : null}

			<Tabs defaultValue={initialTab}>
				<TabsList>
					<TabsTrigger value="daily">日常考勤</TabsTrigger>
					<TabsTrigger value="seminar">组会考勤</TabsTrigger>
					<TabsTrigger value="leave">请假</TabsTrigger>
					<TabsTrigger value="schedule">课表</TabsTrigger>
				</TabsList>

				<TabsContent value="daily" className="space-y-4">
					<Card>
						<CardHeader>
							<CardTitle>第 {activeWeek} 周打卡</CardTitle>
							<CardDescription>缺卡与迟到已排除因上课产生的异常。</CardDescription>
						</CardHeader>
						<CardContent className="space-y-4">
							<Button
								variant="outline"
								onClick={handleExport}
								disabled={isExporting || !daily || daily.rows.length === 0}
							>
								{isExporting ? (
									<Loader2 className="mr-2 h-4 w-4 animate-spin" />
								) : (
									<Download className="mr-2 h-4 w-4" />
								)}
								导出 Excel
							</Button>
							<div className="flex flex-wrap items-center justify-between gap-2">
								<span className="text-sm text-muted-foreground">
									当前显示 {chartData.length} 人
								</span>
								<Toggle
									variant="outline"
									size="sm"
									pressed={onlyAbsent3}
									onPressedChange={setOnlyAbsent3}
								>
									只看缺卡 ≥ 3 次
								</Toggle>
							</div>
							{chartData.length > 0 ? (
								<AttendanceBarChart data={chartData} />
							) : (
								<p className="text-sm text-muted-foreground">
									{onlyAbsent3 ? "本周没有缺卡 ≥ 3 次的同学。" : "本周没有考勤记录。"}
								</p>
							)}
							{daily && daily.rows.length > 0 ? (
								<Table>
									<TableHeader>
										<TableRow>
											<TableHead>姓名</TableHead>
											{daily.dates.map((day) => (
												<TableHead key={day}>{day.slice(5)}</TableHead>
											))}
											<TableHead>缺卡</TableHead>
											<TableHead>迟到</TableHead>
										</TableRow>
									</TableHeader>
									<TableBody>
										{daily.rows.map((row) => (
											<TableRow key={row.member_name}>
												<TableCell className="font-medium">{row.member_name}</TableCell>
												{daily.dates.map((day) => (
													<TableCell
														key={day}
														className={statusClass(row.days[day] ?? "")}
													>
														{row.days[day] || "-"}
													</TableCell>
												))}
												<TableCell>{row.absent_count}</TableCell>
												<TableCell>{row.late_count}</TableCell>
											</TableRow>
										))}
									</TableBody>
								</Table>
							) : (
								<p className="text-sm text-muted-foreground">
									本周还没有日常考勤数据，请先在同步面板里选择「日常考勤」。
								</p>
							)}
						</CardContent>
					</Card>
				</TabsContent>

				<TabsContent value="seminar" className="space-y-4">
					<Card>
						<CardHeader>
							<CardTitle>第 {activeWeek} 周组会出勤</CardTitle>
							<CardDescription>
								{seminar
									? seminar.has_seminar
										? `${seminar.seminar_date} ${WEEKDAY_NAMES[seminar.weekday - 1]}${seminar.period}，应到 ${seminar.expected.length} 人`
										: "该周没有组会"
									: "暂无数据"}
							</CardDescription>
						</CardHeader>
						<CardContent className="space-y-4">
							{seminar ? (
								seminar.has_seminar ? (
									<div className="space-y-3 text-sm">
									<div>
										<span className="font-medium">已出勤（{displayedAttended.length}）：</span>
										{displayedAttended.join("、") || "无"}
										{showingFlow && displayedAttended.length === 0 ? (
											<span className="ml-1 text-muted-foreground">
												（该周还没有打卡流水记录）
											</span>
										) : null}
									</div>
									<div>
										<span className="font-medium">未出勤（{displayedAbsent.length}）：</span>
										<span className={displayedAbsent.length ? "text-rose-600 dark:text-rose-400" : ""}>
											{displayedAbsent.join("、") || "无"}
										</span>
									</div>
									<div>
										<span className="font-medium">请假：</span>
										{seminar.leave.map((item) => item.member_name).join("、") || "无"}
									</div>
									<div>
										<span className="font-medium">课程豁免：</span>
										{seminar.course_exempt.join("、") || "无"}
									</div>
									<div className="flex flex-wrap items-center gap-2">
										<span className="font-medium">数据来源：</span>
										<Badge variant="secondary">
											{showingFlow ? "打卡流水" : "人工调整"}
										</Badge>
										{seminar.has_override ? (
											<Toggle
												variant="outline"
												size="sm"
												pressed={showingFlow}
												onPressedChange={(pressed) =>
													switchSeminarView(pressed ? "flow" : "override")
												}
											>
												{showingFlow ? "显示人工调整" : "显示打卡流水"}
											</Toggle>
										) : null}
									</div>
									</div>
								) : (
									<p className="text-sm text-muted-foreground">
										该周没有组会安排，也没有任何打卡流水记录，因此不计缺勤。切换周次后可查看有组会的周。
									</p>
								)
							) : (
								<EmptyState title="暂无组会考勤" description="同步组会考勤后可在此查看出勤情况。" />
							)}

							<div className="space-y-3 border-t pt-4">
								<div>
									<p className="text-sm font-medium">缺勤次数</p>
									<p className="text-xs text-muted-foreground">
										自上次出勤后的累计缺勤周数，含当前所选周次；请假与当周有课的周不计入，红色表示从未出勤。
									</p>
								</div>
								{isMissedLoading ? (
									<div className="flex items-center gap-2 text-sm text-muted-foreground">
										<Loader2 className="h-4 w-4 animate-spin" />
										正在统计缺勤次数...
									</div>
								) : (
									<MissedBarChart
										data={(missed?.chart ?? []).map((row) => ({
											name: row.name,
											missed: row.missed,
											never: row.never_attended,
										}))}
										emptyText="还没有缺勤记录。"
										unit="缺勤"
										neverLabel="从未出勤"
										missedLabel="出勤过但有缺勤"
									/>
								)}
							</div>

							<div className="grid gap-4 border-t pt-4 md:grid-cols-2">
								<div className="space-y-2">
									<Label htmlFor="roster-text">实际到场名单</Label>
									<Textarea
										id="roster-text"
										rows={5}
										placeholder={"张三、李四\n王五, 赵六"}
										value={rosterText}
										onChange={(event) => setRosterText(event.target.value)}
									/>
									<p className="text-xs text-muted-foreground">
										支持换行、逗号、顿号、分号、制表符分隔，粘贴后按该列表整周覆写。
									</p>
									<div className="flex flex-wrap items-center gap-3">
										<Button
											variant="outline"
											onClick={handleOverwrite}
											disabled={isSubmitting || rosterNames.length === 0}
										>
											{isSubmitting ? (
												<Loader2 className="mr-2 h-4 w-4 animate-spin" />
											) : null}
											按该列表覆写
										</Button>
										<span className="text-xs text-muted-foreground">
											已识别 {rosterNames.length} 人
										</span>
									</div>
								</div>
								<div className="space-y-2">
									<Label htmlFor="leave-text">
										实际请假名单
										{seminar?.has_leave_override ? "（已人工调整）" : ""}
									</Label>
									<Textarea
										id="leave-text"
										rows={5}
										placeholder={"张三、李四\n王五, 赵六"}
										value={leaveText}
										onChange={(event) => setLeaveText(event.target.value)}
									/>
									<p className="text-xs text-muted-foreground">
										支持换行、逗号、顿号、分号、制表符分隔，粘贴后按该列表整周覆写。
									</p>
									<div className="flex flex-wrap items-center gap-3">
										<Button
											variant="outline"
											onClick={handleOverwriteLeave}
											disabled={isLeaveSubmitting || leaveNames.length === 0}
										>
											{isLeaveSubmitting ? (
												<Loader2 className="mr-2 h-4 w-4 animate-spin" />
											) : null}
											按该列表覆写
										</Button>
										<span className="text-xs text-muted-foreground">
											已识别 {leaveNames.length} 人
										</span>
									</div>
								</div>
							</div>
						</CardContent>
					</Card>
				</TabsContent>

				<TabsContent value="leave" className="space-y-4">
					<Card>
						<CardHeader>
							<CardTitle>第 {activeWeek} 周请假</CardTitle>
							<CardDescription>来自请假多维表格。</CardDescription>
						</CardHeader>
						<CardContent>
							{leaves.length === 0 ? (
								<p className="text-sm text-muted-foreground">本周没有请假记录。</p>
							) : (
								<Table>
									<TableHeader>
										<TableRow>
											<TableHead>姓名</TableHead>
											<TableHead>原因</TableHead>
										</TableRow>
									</TableHeader>
									<TableBody>
										{leaves.map((row) => (
											<TableRow key={row.id}>
												<TableCell className="font-medium">{row.member_name}</TableCell>
												<TableCell>{row.reason || "-"}</TableCell>
											</TableRow>
										))}
									</TableBody>
								</Table>
							)}
						</CardContent>
					</Card>
				</TabsContent>

				<TabsContent value="schedule" className="space-y-4">
					<Card>
						<CardHeader>
							<CardTitle>课表</CardTitle>
							<CardDescription>用于日常考勤与组会出勤的课程豁免，也用于排班冲突。</CardDescription>
						</CardHeader>
						<CardContent>
							{scheduleByMember.size === 0 ? (
								<p className="text-sm text-muted-foreground">
									还没有课表数据，请先在同步面板里选择「课表」。
								</p>
							) : (
								<Tabs defaultValue="week">
									<TabsList>
										<TabsTrigger value="week">周视图</TabsTrigger>
										<TabsTrigger value="table">表格</TabsTrigger>
									</TabsList>
									<TabsContent value="week" className="mt-4">
										<ScheduleWeekGrid entries={schedule} />
									</TabsContent>
									<TabsContent value="table" className="mt-4">
										<Table>
											<TableHeader>
												<TableRow>
													<TableHead>姓名</TableHead>
													{WEEKDAY_NAMES.slice(0, 5).map((day) => (
														<TableHead key={day}>{day}</TableHead>
													))}
												</TableRow>
											</TableHeader>
											<TableBody>
												{Array.from(scheduleByMember.entries()).map(([name, days]) => (
													<TableRow key={name}>
														<TableCell className="font-medium align-top">{name}</TableCell>
														{[1, 2, 3, 4, 5].map((weekday) => (
															<TableCell key={weekday} className="align-top text-xs">
																{(days[weekday] ?? []).join("、") || "-"}
															</TableCell>
														))}
													</TableRow>
												))}
											</TableBody>
										</Table>
									</TabsContent>
								</Tabs>
							)}
						</CardContent>
					</Card>
				</TabsContent>
			</Tabs>
		</div>
	);
}

export default function AttendancePage() {
	return (
		<Suspense
			fallback={
				<div className="mx-auto w-full max-w-5xl px-6 py-8">
					<div className="flex items-center gap-2 text-sm text-muted-foreground">
						<Loader2 className="h-4 w-4 animate-spin" />
						正在加载考勤数据...
					</div>
				</div>
			}
		>
			<AttendancePageContent />
		</Suspense>
	);
}
