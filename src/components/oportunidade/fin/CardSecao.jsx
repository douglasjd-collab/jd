import React from 'react';
import { Card } from '@/components/ui/card';

const CORES = {
  blue: 'bg-blue-50 text-blue-700 border-blue-200',
  green: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  purple: 'bg-purple-50 text-purple-700 border-purple-200',
  orange: 'bg-orange-50 text-orange-700 border-orange-200',
};

export default function CardSecao({ title, icon: Icone, cor = 'blue', acao, children, className = '' }) {
  return (
    <Card className={`overflow-hidden border shadow-sm ${className}`}>
      <div className={`px-4 py-3 border-b flex items-center justify-between gap-2 ${CORES[cor] || CORES.blue}`}>
        <span className="font-semibold text-sm flex items-center gap-2">
          {Icone && <Icone className="w-4 h-4" />}
          {title}
        </span>
        {acao}
      </div>
      <div className="p-4 space-y-3">{children}</div>
    </Card>
  );
}