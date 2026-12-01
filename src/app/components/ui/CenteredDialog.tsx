"use client";

import { motion, AnimatePresence } from "framer-motion";
import type { ReactNode } from "react";

interface CenteredDialogProps {
  isOpen: boolean;
  onClose: () => void;
  widthClass?: string;
  paddingClass?: string;
  /** false when the content already carries its own role="dialog" (avoids a nested dialog). */
  semantics?: boolean;
  /** The dialog's accessible name (aria-label). */
  label?: string;
  children: ReactNode;
}

const dialogVariants = {
  hidden: { opacity: 0, scale: 0.92, y: 20 },
  visible: {
    opacity: 1,
    scale: 1,
    y: 0,
    transition: { type: "spring" as const, stiffness: 300, damping: 25 },
  },
  exit: {
    opacity: 0,
    scale: 0.92,
    y: 20,
    transition: { duration: 0.15 },
  },
};

const backdropVariants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { duration: 0.2 } },
  exit: { opacity: 0, transition: { duration: 0.2 } },
};

export default function CenteredDialog({
  isOpen,
  onClose,
  widthClass = "max-w-md",
  paddingClass = "p-6",
  semantics = true,
  label,
  children,
}: CenteredDialogProps) {
  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center">
          <motion.div
            variants={backdropVariants}
            initial="hidden"
            animate="visible"
            exit="exit"
            className="absolute inset-0 bg-black/40 backdrop-blur-sm"
            onClick={onClose}
          />
          <motion.div
            variants={dialogVariants}
            initial="hidden"
            animate="visible"
            exit="exit"
            {...(semantics && { role: "dialog", "aria-modal": true, "aria-label": label })}
            className={`relative w-full ${widthClass} glass-dialog rounded-[var(--glass-radius-xl)] ${paddingClass}`}
          >
            {children}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
