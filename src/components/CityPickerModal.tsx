import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { LocateFixed, MapPin, Search, X } from 'lucide-react';
import { DesktopWidget, WeatherClockConfig } from '../types';
import { CityCandidate, searchCities } from '../utils/weather';
import { SPRINGS } from '../motion/tokens';
import { ScrollArea } from './ScrollArea';

interface CityPickerModalProps {
  widget: DesktopWidget;
  onSelectCity: (
    widgetId: string,
    patch: { city?: string; latitude?: number; longitude?: number }
  ) => void;
  onClose: () => void;
}

const PRESET_CITIES: CityCandidate[] = [
  { name: '北京', admin1: '北京市', country: '中国', latitude: 39.9042, longitude: 116.4074 },
  { name: '上海', admin1: '上海市', country: '中国', latitude: 31.2304, longitude: 121.4737 },
  { name: '广州', admin1: '广东省', country: '中国', latitude: 23.1291, longitude: 113.2644 },
  { name: '深圳', admin1: '广东省', country: '中国', latitude: 22.5431, longitude: 114.0579 },
  { name: '长沙', admin1: '湖南省', country: '中国', latitude: 28.2282, longitude: 112.9388 },
  { name: '成都', admin1: '四川省', country: '中国', latitude: 30.5728, longitude: 104.0668 },
  { name: '杭州', admin1: '浙江省', country: '中国', latitude: 30.2741, longitude: 120.1551 },
  { name: '武汉', admin1: '湖北省', country: '中国', latitude: 30.5928, longitude: 114.3055 },
];

export const CityPickerModal: React.FC<CityPickerModalProps> = ({
  widget,
  onSelectCity,
  onClose,
}) => {
  const [query, setQuery] = useState((widget.config as WeatherClockConfig | undefined)?.city ?? '');
  const [results, setResults] = useState<CityCandidate[]>([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setResults([]);
      setSearching(false);
      return;
    }
    let alive = true;
    setSearching(true);
    const timer = window.setTimeout(() => {
      searchCities(q)
        .then((list) => {
          if (alive) {
            setResults(list);
            setSearching(false);
          }
        })
        .catch(() => {
          if (alive) setSearching(false);
        });
    }, 320);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [query]);

  const list = query.trim() ? results : PRESET_CITIES;

  return (
    <motion.div
      data-overlay="CityPickerModal"
      className="md3-scrim fixed inset-0 z-[88] flex items-center justify-center"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.14 }}
      onClick={onClose}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label="选择城市"
        onClick={(e) => e.stopPropagation()}
        initial={{ opacity: 0, scale: 0.95, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 4, transition: { duration: 0.14 } }}
        transition={SPRINGS.smooth}
        className="md3-dialog flex max-h-[78vh] w-[390px] max-w-[92vw] flex-col overflow-hidden"
      >
        <div className="flex items-center justify-between px-5 pb-3 pt-5">
          <div className="flex items-center gap-3">
            <span className="md3-icon-badge" aria-hidden>
              <MapPin size={17} />
            </span>
            <h3 className="text-[18px] font-medium tracking-tight">选择城市</h3>
          </div>
          <button type="button" aria-label="关闭" className="md3-icon-btn" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="flex items-center gap-2 px-5 pb-3 pt-1">
          <div className="md3-search-bar flex-1">
            <Search size={15} className="shrink-0 md3-muted" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="输入城市、区或县（如 岳麓区、海淀区）"
            />
          </div>
          <motion.button
            type="button"
            whileTap={{ scale: 0.96 }}
            transition={SPRINGS.snappy}
            className="md3-btn md3-btn-tonal shrink-0 px-3.5"
            style={{ minHeight: 44 }}
            onClick={() => {
              onSelectCity(widget.id, {
                city: undefined,
                latitude: undefined,
                longitude: undefined,
              });
              onClose();
            }}
          >
            <LocateFixed size={15} />
            <span>自动</span>
          </motion.button>
        </div>

        <ScrollArea className="flex-auto min-h-0" contentClassName="px-4 pb-4" trackInset={6}>
          {searching ? (
            <div className="py-8 text-center text-[13px] md3-muted">搜索中…</div>
          ) : list.length === 0 ? (
            <div className="py-8 text-center text-[13px] md3-muted">未找到匹配城市</div>
          ) : (
            <div className="flex flex-col gap-1">
              {list.map((c) => {
                const region =
                  c.admin1 && c.country && !c.admin1.includes(c.country)
                    ? `${c.admin1} · ${c.country}`
                    : c.admin1 || c.country || '';
                return (
                  <button
                    key={`${c.name}-${c.latitude}-${c.longitude}`}
                    type="button"
                    className="md3-menu-item"
                    onClick={() => {
                      onSelectCity(widget.id, {
                        city: c.name,
                        latitude: c.latitude,
                        longitude: c.longitude,
                      });
                      onClose();
                    }}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <MapPin size={14} className="shrink-0 md3-muted" />
                      <span className="truncate font-medium">{c.name}</span>
                    </span>
                    {region && (
                      <span className="ml-2 shrink-0 text-[11.5px] md3-muted">{region}</span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </ScrollArea>
      </motion.div>
    </motion.div>
  );
};
