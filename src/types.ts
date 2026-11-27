export type User = {
  uid: string;
  email: string;
  displayName: string | null;
  photoURL: string | null;
  createdAt: number;
  updatedAt?: number;
  avatarUrl?: string;
};

export type Member = {
  id: string;
  societyId: string;
  userId?: string;
  name: string;
  email?: string;
  role: 'admin' | 'member' | 'president' | 'secretary' | 'promoter';
  status: 'active' | 'inactive';
  gender?: 'male' | 'female' | 'other';
  dob?: string;
  aadharNo?: string;
  panNo?: string;
  phone?: string;
  joinedAt: number;
  shares: number;
  avatarUrl?: string;
  createdAt?: any;
  createdBy?: string;
  createdByName?: string;
  createdByDevice?: string;
  updatedBy?: string;
  updatedByName?: string;
  updatedByDevice?: string;
  updatedAt?: any;
};

export type SplitType = 'equal' | 'percentage' | 'custom' | 'shares';
export type Frequency = 'daily' | 'weekly' | 'monthly' | 'yearly';

export type Split = {
  memberId: string;
  amount: number;
  percentage?: number;
};

export type Expense = {
  id: string;
  societyId?: string;
  description: string;
  amount: number;
  category: string;
  paidBy: string; // memberId or 'bank'
  date: string;
  splitType: SplitType;
  splits: Split[];
  createdAt: any;
  createdBy?: string;
  createdByName?: string;
  createdByDevice?: string;
  updatedBy?: string;
  updatedByName?: string;
  updatedByDevice?: string;
  updatedAt?: any;
  isRecurring?: boolean;
  recurringFrequency?: Frequency;
};

export type RecurringTemplate = {
  id: string;
  description: string;
  amount: number;
  category: string;
  paidBy: string;
  date?: string;
  splitType: SplitType;
  splits: Split[];
  frequency: Frequency;
  nextExecutionDate: number;
  lastExecutedAt?: number;
  active: boolean;
  isRecurring?: boolean;
  createdAt?: any;
  createdBy?: string;
  createdByName?: string;
  updatedAt?: any;
  updatedByName?: string;
  updatedByDevice?: string;
};

export type ShareTransaction = {
  id: string;
  memberId: string;
  memberName?: string;
  previousUnits: number;
  newUnits: number;
  change: number;
  reason: string;
  createdAt: any;
  createdBy?: string;
  createdByName?: string;
};

export type TaskStatus = 'todo' | 'in_progress' | 'done';
export type TaskPriority = 'low' | 'medium' | 'high';

export type Income = {
  id: string;
  source: string;
  amount: number;
  category: string;
  date: string;
  notes?: string;
  createdAt: any;
  createdBy: string;
  createdByName?: string;
  createdByDevice?: string;
  updatedBy?: string;
  updatedByName?: string;
  updatedByDevice?: string;
  updatedAt?: any;
  submittedToBank?: boolean;
};

export type Task = {
  id: string;
  societyId: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  assignedTo?: string; // memberId
  dueDate?: number;
  createdAt: number;
  createdBy?: string;
  createdByName?: string;
  createdByDevice?: string;
  updatedByName?: string;
  updatedByDevice?: string;
  updatedAt?: any;
};

export type OnboardingRecord = {
  id: string;
  name: string;
  email?: string;
  suggestedRole: Member['role'];
  gender?: 'male' | 'female' | 'other';
  dob?: string;
  aadharNo?: string;
  panNo?: string;
  phone?: string;
  notes?: string;
  shares?: number;
  status?: string;
  createdAt: any;
  createdBy?: string;
  createdByName?: string;
  createdByDevice?: string;
  updatedByName?: string;
  updatedByDevice?: string;
  updatedAt?: any;
};

export type AppSettings = {
  id: string;
  sharePrice: number;
  monthlySpentTarget?: number;
  orgName?: string;
  orgLocation?: string;
  selfRegistration?: boolean;
  expenseVisibility?: boolean;
  settlementNotifications?: boolean;
  customExpenseCategories?: string[];
  customIncomeCategories?: string[];
  updatedAt: number;
  updatedByName?: string;
};
