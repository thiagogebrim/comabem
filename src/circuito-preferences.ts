import { createContext, useContext } from 'react';
import type { City } from './model';

export const DefaultCityContext = createContext<City | undefined>(undefined);
export const useDefaultCity = () => useContext(DefaultCityContext);
