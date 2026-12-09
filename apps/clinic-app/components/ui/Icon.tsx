// token-guard:ignore-file (contains the legacy emoji -> icon lookup table)
import React, { useEffect, useRef } from 'react';
import { Animated, Platform } from 'react-native';
import { Svg, Path } from 'react-native-svg';
import {
  Accessibility,
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  AppWindow,
  Apple,
  Archive,
  Baby,
  BadgePercent,
  Bandage,
  Banknote,
  BanknoteCheck,
  BarChart3,
  Bell,
  Bold,
  BookOpen,
  Briefcase,
  BriefcaseMedical,
  Bug,
  Building2,
  Calculator,
  Calendar,
  CalendarCheck,
  CalendarClock,
  CalendarDays,
  CalendarSync,
  Camera,
  CameraOff,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Cigarette,
  Circle,
  CircleDot,
  ClipboardCheck,
  ClipboardList,
  ClipboardPen,
  Clock,
  ClockAlert,
  Cloud,
  Code,
  Copy,
  CreditCard,
  Crop,
  Dna,
  Download,
  Droplet,
  Dumbbell,
  EarOff,
  ExternalLink,
  Eye,
  EyeOff,
  FileBadge,
  FileCheck,
  FileClock,
  FileHeart,
  FileImage,
  FileOutput,
  FileSearch,
  FileText,
  // lucide-react-native v1.52+ maps FlipVertical2 to triangles-centerline-dashed-vertical
  // (left/right triangles across a vertical mirror axis), matching horizontal video mirroring.
  FlipVertical2,
  FlaskConical,
  Folder,
  FolderArchive,
  FolderHeart,
  FolderOpen,
  Footprints,
  Gauge,
  Globe,
  GraduationCap,
  GripVertical,
  HandCoins,
  Heading,
  HeartHandshake,
  HeartPulse,
  HelpCircle,
  Hourglass,
  HouseHeart,
  IdCard,
  Info,
  Italic,
  KeyRound,
  Landmark,
  LayoutDashboard,
  LayoutGrid,
  Lightbulb,
  Link,
  List,
  ListChecks,
  ListOrdered,
  ListTodo,
  Lock,
  LogOut,
  Mail,
  MapPin,
  Maximize2,
  Menu,
  MessageSquare,
  MessageSquareText,
  Mic,
  MicOff,
  Microscope,
  Minimize2,
  Minus,
  Monitor,
  MonitorOff,
  MonitorUp,
  Moon,
  MoreHorizontal,
  MoreVertical,
  Navigation,
  NotebookTabs,
  PanelLeft,
  PanelRight,
  PanelTop,
  Paperclip,
  Palette,
  Pause,
  Pencil,
  PhilippinePeso,
  Phone,
  PhoneOff,
  Pill,
  PillBottle,
  Play,
  Plus,
  Printer,
  QrCode,
  Quote,
  Radio,
  Receipt,
  ReceiptText,
  RectangleHorizontal,
  RectangleVertical,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Ruler,
  Save,
  Scale,
  ScanLine,
  Scissors,
  ScrollText,
  Search,
  Send,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  ShieldPlus,
  ShoppingBag,
  Signature,
  Siren,
  SlidersHorizontal,
  Smartphone,
  Star,
  Stethoscope,
  Strikethrough,
  Sun,
  SwitchCamera,
  Syringe,
  Table2,
  Tag,
  Thermometer,
  Ticket,
  TicketCheck,
  TicketPlus,
  Timer,
  Trash2,
  Tv,
  Undo,
  Unlink,
  Upload,
  User,
  UserCheck,
  UserSearch,
  Users,
  Utensils,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  Wifi,
  Wine,
  Workflow,
  Wrench,
  X,
  Zap,
  ZoomIn,
  ZoomOut,
  type LucideIcon,
  type LucideProps,
} from 'lucide-react-native';
import { theme } from '../../constants/theme';

/**
 * Custom Lucide-style tooth icon (Lucide core does not ship a molar/tooth glyph).
 * Matches Lucide's 24×24 grid, 2px stroke, round linecaps/linejoins, and prop contract.
 */
const ToothIcon: LucideIcon = React.forwardRef(
  ({ size = 24, color = 'currentColor', strokeWidth = 2, ...rest }: LucideProps, _ref) => (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...rest}
    >
      <Path d="M12 5.2C14.2 3.2 19 3.6 19.3 8.2C19.5 11.4 17.8 13.8 17.1 17.6C16.7 19.8 15.8 21 14.8 21C13.8 21 13.3 19.2 12.8 17.4C12.6 16.5 12.3 16 12 16C11.7 16 11.4 16.5 11.2 17.4C10.7 19.2 10.2 21 9.2 21C8.2 21 7.3 19.8 6.9 17.6C6.2 13.8 4.5 11.4 4.7 8.2C5 3.6 9.8 3.2 12 5.2Z" />
    </Svg>
  )
);
ToothIcon.displayName = 'ToothIcon';

/**
 * Semantic icon registry. Screens refer to icons by meaning (`patients`, `billing`)
 * so the underlying glyph can change in one place. Backed by Lucide - the same set
 * the Portal and Patient app use.
 */
export const ICONS = {
  // Navigation / modules
  dashboard: LayoutDashboard,
  patients: Users,
  patient: User,
  patientVerified: UserCheck,
  physician: User,
  staff: Users,
  users: Users,
  appointments: CalendarDays,
  calendar: Calendar,
  calendarCheck: CalendarCheck,
  calendarSync: CalendarSync,
  consultations: Stethoscope,
  billing: CreditCard,
  yakap: ShieldCheck,
  tools: Wrench,
  calculator: Calculator,
  bookOpen: BookOpen,
  qrCode: QrCode,
  tv: Tv,
  scale: Scale,
  ruler: Ruler,
  externalLink: ExternalLink,
  shield: Shield,
  shieldAlert: ShieldAlert,
  shieldCheck: ShieldCheck,
  shieldPlus: ShieldPlus,
  settings: Settings,
  chart: BarChart3,
  clinic: Building2,
  landmark: Landmark,

  // Actions
  search: Search,
  plus: Plus,
  close: X,
  check: Check,
  checkCircle: CheckCircle2,
  edit: Pencil,
  save: Save,
  send: Send,
  copy: Copy,
  trash: Trash2,
  print: Printer,
  printer: Printer,
  download: Download,
  upload: Upload,
  refresh: RefreshCw,
  portrait: RectangleVertical,
  landscape: RectangleHorizontal,
  flipHorizontal: FlipVertical2,
  undo: Undo,
  palette: Palette,
  maximize: Maximize2,
  minimize: Minimize2,
  zoomIn: ZoomIn,
  zoomOut: ZoomOut,
  minus: Minus,
  crop: Crop,
  menu: Menu,
  more: MoreHorizontal,
  moreVertical: MoreVertical,
  kebab: MoreVertical,
  gripVertical: GripVertical,
  dragHandle: GripVertical,
  logout: LogOut,
  lock: Lock,
  key: KeyRound,
  eye: Eye,
  eyeOff: EyeOff,
  layoutModal: AppWindow,
  layoutSplit: PanelLeft,
  layoutDrawer: PanelRight,
  panelTop: PanelTop,
  grid: LayoutGrid,
  list: List,
  listOrdered: ListOrdered,
  listTodo: ListTodo,
  heading: Heading,
  bold: Bold,
  italic: Italic,
  strikethrough: Strikethrough,
  quote: Quote,
  code: Code,
  table: Table2,
  filter: SlidersHorizontal,
  sliders: SlidersHorizontal,

  // Direction
  arrowRight: ArrowRight,
  arrowLeft: ArrowLeft,
  arrowUp: ArrowUp,
  arrowDown: ArrowDown,
  arrowUpRight: ArrowUpRight,
  navigation: Navigation,
  chevronRight: ChevronRight,
  chevronLeft: ChevronLeft,
  chevronDown: ChevronDown,
  chevronUp: ChevronUp,

  // Status / feedback
  alert: AlertTriangle,
  alertCircle: AlertCircle,
  help: HelpCircle,
  helpCircle: HelpCircle,
  info: Info,
  emergency: Siren,
  bell: Bell,
  clock: Clock,
  timer: Timer,
  hourglass: Hourglass,
  zap: Zap,
  star: Star,
  dot: Circle,
  lightbulb: Lightbulb,

  // Clinical
  heartPulse: HeartPulse,
  heartHandshake: HeartHandshake,
  houseHeart: HouseHeart,
  activity: Activity,
  droplet: Droplet,
  pill: Pill,
  pillBottle: PillBottle,
  syringe: Syringe,
  bandage: Bandage,
  scissors: Scissors,
  cigarette: Cigarette,
  wine: Wine,
  dumbbell: Dumbbell,
  utensils: Utensils,
  apple: Apple,
  footprints: Footprints,
  dna: Dna,
  gauge: Gauge,
  lab: FlaskConical,
  microscope: Microscope,
  bug: Bug,
  scan: ScanLine,
  stethoscope: Stethoscope,
  thermometer: Thermometer,
  mapPin: MapPin,
  medical: BriefcaseMedical,
  tooth: ToothIcon,
  accessibility: Accessibility,
  earOff: EarOff,
  baby: Baby,

  // Documents / misc
  file: FileText,
  fileHeart: FileHeart,
  fileBadge: FileBadge,
  fileCheck: FileCheck,
  fileClock: FileClock,
  fileSearch: FileSearch,
  fileOutput: FileOutput,
  fileImage: FileImage,
  scroll: ScrollText,
  clipboard: ClipboardList,
  clipboardCheck: ClipboardCheck,
  clipboardPen: ClipboardPen,
  notebookTabs: NotebookTabs,
  listChecks: ListChecks,
  workflow: Workflow,
  signature: Signature,
  idCard: IdCard,
  calendarClock: CalendarClock,
  receipt: Receipt,
  receiptText: ReceiptText,
  peso: PhilippinePeso,
  cash: Banknote,
  paymentSettled: BanknoteCheck,
  handCoins: HandCoins,
  discount: BadgePercent,
  retail: ShoppingBag,
  overdue: ClockAlert,
  patientSearch: UserSearch,
  tag: Tag,
  ticket: Ticket,
  ticketPlus: TicketPlus,
  ticketCheck: TicketCheck,
  paperclip: Paperclip,
  folder: Folder,
  folderOpen: FolderOpen,
  folderHeart: FolderHeart,
  folderArchive: FolderArchive,
  play: Play,
  pause: Pause,
  rotateCcw: RotateCcw,
  rotateCw: RotateCw,
  archive: Archive,
  camera: Camera,
  cameraOff: CameraOff,
  video: Video,
  videoOff: VideoOff,
  mic: Mic,
  micOff: MicOff,
  phone: Phone,
  phoneOff: PhoneOff,
  screenShare: MonitorUp,
  screenShareOff: MonitorOff,
  switchCamera: SwitchCamera,
  recordDot: CircleDot,
  mail: Mail,
  globe: Globe,
  wifi: Wifi,
  radio: Radio,
  smartphone: Smartphone,
  link: Link,
  unlink: Unlink,
  graduation: GraduationCap,
  briefcase: Briefcase,
  message: MessageSquare,
  messageSquare: MessageSquare,
  messageSquareText: MessageSquareText,
  monitor: Monitor,
  sun: Sun,
  moon: Moon,
  cloud: Cloud,
  volume2: Volume2,
  volumeX: VolumeX,
} satisfies Record<string, LucideIcon>;

export type IconName = keyof typeof ICONS;

/**
 * Legacy glyph -> icon mapping. Lets primitives (`Button icon=`, `Badge icon=`, ...)
 * accept either an IconName or an old emoji while screens are migrated.
 */
const LEGACY_GLYPHS: Record<string, IconName> = {
  '📊': 'chart', '👥': 'patients', '🩺': 'consultations', '📅': 'appointments', '💳': 'billing',
  '🛡️': 'yakap', '🛡': 'yakap', '⚙️': 'settings', '⚙': 'settings', '✕': 'close', '⚠️': 'alert', '⚠': 'alert',
  '✓': 'check', '🖨️': 'print', '🖨': 'print', '→': 'arrowRight', '🚨': 'emergency', '⏳': 'hourglass',
  '📞': 'phone', '📄': 'file', '🟢': 'dot', '🟡': 'dot', '⭐': 'star', '⚡': 'zap', '👁️': 'eye', '👁': 'eye',
  '🏥': 'clinic', '💡': 'lightbulb', '📜': 'scroll', '📡': 'radio', '💵': 'cash', '📑': 'file',
  '⏱️': 'timer', '⏱': 'timer', '🎟️': 'ticket', '🎟': 'ticket', '📋': 'clipboard', '🔬': 'microscope',
  '🦠': 'bug', '🧪': 'lab', '💉': 'syringe', '👨': 'patient', '⚕️': 'medical', '⚕': 'medical',
  '💰': 'cash', '🏷️': 'tag', '🏷': 'tag', '📶': 'wifi', '↻': 'refresh', '🔍': 'search', '🎓': 'graduation',
  '💼': 'briefcase', '👵': 'patient', '🩸': 'droplet', '♿': 'accessibility', '👤': 'patient', '💊': 'pill',
  '✅': 'checkCircle', '📎': 'paperclip', '📁': 'folder', '🔐': 'lock', '📝': 'edit', '📥': 'download',
  '📷': 'camera', '🩻': 'scan', '🔑': 'key', '🌐': 'globe', '🏛️': 'landmark', '🏛': 'landmark',
  '🏢': 'clinic', '✉️': 'mail', '✉': 'mail', '←': 'arrowLeft', '↗': 'arrowUpRight', '👶': 'baby',
  '💾': 'save', '📱': 'smartphone', '↑': 'arrowUp', '↓': 'arrowDown',
};

/** Resolves an IconName or legacy glyph to an IconName, or null if neither. */
export function resolveIconName(value?: string | null): IconName | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (trimmed in ICONS) return trimmed as IconName;
  return LEGACY_GLYPHS[trimmed] ?? null;
}

export interface IconProps {
  name: IconName;
  size?: number;
  color?: string;
  strokeWidth?: number;
  spin?: boolean;
}

export default function Icon({
  name,
  size = theme.sizes.iconMd,
  color = theme.colors.text,
  strokeWidth = 2,
  spin = false,
}: IconProps) {
  const Glyph = ICONS[name] ?? Circle;

  if (spin) {
    return (
      <SpinningIconGlyph
        Glyph={Glyph}
        size={size}
        color={color}
        strokeWidth={strokeWidth}
      />
    );
  }

  return <Glyph size={size} color={color} strokeWidth={strokeWidth} />;
}

function SpinningIconGlyph({
  Glyph,
  size,
  color,
  strokeWidth,
}: {
  Glyph: any;
  size: number;
  color: string;
  strokeWidth: number;
}) {
  const isWeb = Platform.OS === 'web';
  const spinAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (isWeb) return;
    let loop: Animated.CompositeAnimation | null = null;
    if (spinAnim && typeof spinAnim.setValue === 'function') {
      spinAnim.setValue(0);
    }
    if (Animated && typeof Animated.loop === 'function' && typeof Animated.timing === 'function') {
      loop = Animated.loop(
        Animated.timing(spinAnim, {
          toValue: 1,
          duration: 850,
          easing: (t) => t,
          useNativeDriver: true,
        })
      );
      loop.start();
    }
    return () => {
      if (loop && typeof loop.stop === 'function') loop.stop();
    };
  }, [spinAnim, isWeb]);

  const rotation =
    !isWeb && spinAnim && typeof spinAnim.interpolate === 'function'
      ? spinAnim.interpolate({
          inputRange: [0, 1],
          outputRange: ['0deg', '360deg'],
        })
      : '0deg';

  useEffect(() => {
    if (
      isWeb &&
      typeof document !== 'undefined' &&
      typeof document.getElementById === 'function' &&
      typeof document.createElement === 'function' &&
      document.head
    ) {
      const styleId = 'clinicez-spin-style-v2';
      if (!document.getElementById(styleId)) {
        const styleEl = document.createElement('style');
        styleEl.id = styleId;
        styleEl.textContent = `
          @keyframes clinicez-spin {
            from { transform: rotate(0deg); }
            to { transform: rotate(360deg); }
          }
          .clinicez-spin-glyph,
          [data-clinicez-spin="true"] {
            animation: clinicez-spin 0.85s linear infinite !important;
            transform-origin: center center !important;
            display: inline-flex !important;
            align-items: center !important;
            justify-content: center !important;
          }
        `;
        document.head.appendChild(styleEl);
      }
    }
  }, [isWeb]);

  return (
    <Animated.View
      accessibilityRole="image"
      // @ts-ignore React Native Web forwards dataSet to data-* DOM attributes
      dataSet={isWeb ? { clinicezSpin: 'true' } : undefined}
      // @ts-ignore React Native Web className fallback
      className={isWeb ? 'clinicez-spin-glyph' : undefined}
      style={[
        {
          width: size,
          height: size,
          alignItems: 'center',
          justifyContent: 'center',
          transform: isWeb ? undefined : [{ rotate: rotation }],
        },
        isWeb && ({
          animationName: 'clinicez-spin',
          animationDuration: '0.85s',
          animationIterationCount: 'infinite',
          animationTimingFunction: 'linear',
          transformOrigin: 'center center',
        } as any),
      ]}
    >
      <Glyph size={size} color={color} strokeWidth={strokeWidth} />
    </Animated.View>
  );
}

/**
 * Renders `value` as an icon when it names one (or is a known legacy glyph), otherwise
 * as nothing. Used by primitives that take an `icon` prop.
 */
export function IconSlot({
  value,
  size = theme.sizes.iconSm,
  color,
  spin = false,
}: {
  value?: string | null;
  size?: number;
  color?: string;
  spin?: boolean;
}) {
  const name = resolveIconName(value);
  if (!name) return null;
  return <Icon name={name} size={size} color={color} spin={spin} />;
}
