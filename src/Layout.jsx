import { CHAVES_FINANCEIRO_LIBERAVEIS } from './components/forms/permissoesPerfil';
import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { createPageUrl } from './utils';
import { base44 } from '@/api/base44Client';
import {
        LayoutDashboard,
        Users,
        UserCircle,
        Building2,
        FileSpreadsheet,
        ShoppingCart,
        Upload,
        FileText,
        Settings,
        LogOut,
        Menu,
        X,
        ChevronDown,
        Wallet,
        Image as ImageIcon,
        TrendingUp,
        Camera,
        Calculator,
        Calendar,
        MessageSquare,
        Megaphone,
        Moon,
        Sun,
        Loader2,
        CheckSquare,
        Plug,
        Send,
        Zap,
        Edit3,
        Shield,
        Car,
        Phone,
        Activity,
        Brain
      } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import LogoUploader from '@/components/ui/LogoUploader';
import EditarPerfilModal from '@/components/ui/EditarPerfilModal';
import EditarNomeEmpresaModal from '@/components/ui/EditarNomeEmpresaModal';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import AntiTranslateGuard from '@/components/AntiTranslateGuard';
import { Toaster, toast } from 'sonner';
import VendaForm from '@/components/forms/VendaForm';
import AlertasTarefasPopup from '@/components/tarefas/AlertasTarefasPopup';
import AlertasTarefasAtrasadas from '@/components/tarefas/AlertasTarefasAtrasadas';
import CentralAtendimento from '@/components/atendimento/CentralAtendimento';
import CampanhaMonitorGlobal from '@/components/campanhas/CampanhaMonitorGlobal';
import ChatFlutuante from '@/components/chat/ChatFlutuante';
import PopupChamadaRecebida from '@/components/chat/PopupChamadaRecebida';
import ConfiguracaoRecebimentoLigacoes from '@/components/chat/ConfiguracaoRecebimentoLigacoes';

// Consultas com opções ({ limit, fields }) devolvem uma página ({ items });
// consultas posicionais devolvem a lista direta.
const listaDe = (resultado) => (Array.isArray(resultado) ? resultado : (resultado?.items || []));

export default function Layout({ children, currentPageName }) {
  const [user, setUser] = useState(null);
  const [loadingUser, setLoadingUser] = useState(true);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [expandedMenus, setExpandedMenus] = useState({});
  const [logoUrl, setLogoUrl] = useState(null);
  const [logoUploaderOpen, setLogoUploaderOpen] = useState(false);
  const [editarPerfilOpen, setEditarPerfilOpen] = useState(false);
  const [editarNomeEmpresaOpen, setEditarNomeEmpresaOpen] = useState(false);
  const [ligacoesOpen, setLigacoesOpen] = useState(false);
  const [novaVendaConsorcioOpen, setNovaVendaConsorcioOpen] = useState(false);
  const [tarefasVencidas, setTarefasVencidas] = useState(0);
  const [tarefasNovas, setTarefasNovas] = useState(0);
  const [comissoesPendentes, setComissoesPendentes] = useState(0);
  const [comissoesConsorcioPendentes, setComissoesConsorcioPendentes] = useState(0);
  const [mensagensNaoLidas, setMensagensNaoLidas] = useState(0);
  const [agendaAgendados, setAgendaAgendados] = useState(0);
  const [agendaAtrasados, setAgendaAtrasados] = useState(0);
  const [darkMode, setDarkMode] = useState(() => {
    const saved = localStorage.getItem('darkMode');
    return saved ? JSON.parse(saved) : false;
  });

  useEffect(() => {
    localStorage.setItem('darkMode', JSON.stringify(darkMode));
    if (darkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [darkMode]);

  const toggleDarkMode = () => setDarkMode(!darkMode);

  useEffect(() => {
    loadUser();
    loadLogo();
  }, []);

  // Contingência do agendador: enquanto houver uma sessão ativa no CRM,
  // verifica pendências vencidas e aciona o processador dedicado.
  // A trava no backend impede duplicidade entre abas, usuários e o cron.
  useEffect(() => {
    if (!user) return;

    const chaveUltimaVerificacao = 'mensagens_agendadas_heartbeat';
    const verificarAgendamentos = async () => {
      if (document.visibilityState === 'hidden') return;

      const agora = Date.now();
      const ultima = Number(localStorage.getItem(chaveUltimaVerificacao) || 0);
      if (agora - ultima < 45000) return;
      localStorage.setItem(chaveUltimaVerificacao, String(agora));

      try {
        const pendentes = await base44.entities.MensagemAgendada.filter(
          {
            status: 'agendada',
            proxima_execucao: { $lte: new Date().toISOString() },
          },
          'proxima_execucao',
          1
        );

        if (pendentes.length > 0) {
          await base44.functions.invoke('processarMensagensAgendadas', {
            origem: 'heartbeat_crm',
          });
        }
      } catch (error) {
        console.error('Falha no heartbeat de mensagens agendadas:', error);
      }
    };

    void verificarAgendamentos();
    const intervalo = window.setInterval(verificarAgendamentos, 60000);
    const aoVoltarParaAba = () => {
      if (document.visibilityState === 'visible') void verificarAgendamentos();
    };
    document.addEventListener('visibilitychange', aoVoltarParaAba);

    return () => {
      window.clearInterval(intervalo);
      document.removeEventListener('visibilitychange', aoVoltarParaAba);
    };
  }, [user]);

  useEffect(() => {
    if (!user) return;
    // Buscar comissões pendentes (vendedores com comissão do banco recebida mas não paga ao vendedor)
    const isAdminPerfil = ['master', 'super_admin', 'admin'].includes(user.perfil);
    if (isAdminPerfil) {
      const filtroBase = user.empresa_id ? { empresa_id: user.empresa_id } : {};
      // Traz apenas os campos usados na contagem — evita carregar milhares de
      // propostas completas em cada troca de tela.
      base44.entities.Proposta.filter(filtroBase, {
        limit: 3000,
        fields: ['produto', 'comissao_banco_recebida', 'comissao_vendedor_paga', 'vendedor_id'],
      }).then(resposta => {
        const propostas = listaDe(resposta);
        const comPendencia = propostas.filter(p =>
          p.produto !== 'consorcio' && p.produto !== 'financiamento' &&
          p.comissao_banco_recebida === true &&
          !p.comissao_vendedor_paga
        );
        // Contar vendedores únicos com pendência
        const vendedoresUnicos = new Set(comPendencia.map(p => p.vendedor_id || 'sem-vendedor'));
        setComissoesPendentes(vendedoresUnicos.size);
      }).catch(() => {});

      // Consórcio: ComissaoAPagar pendentes com grupo/cota
      const filtroConsorcio = user.empresa_id ? { empresa_id: user.empresa_id } : {};
      base44.entities.ComissaoAPagar.filter(filtroConsorcio, {
        limit: 2000,
        fields: ['grupo', 'cota', 'status_pagamento', 'vendedor_id', 'pagamento_id'],
      }).then(resposta => {
        const comissoes = listaDe(resposta);
        const pendentesConsorcio = comissoes.filter(c =>
          c.grupo && c.cota && !c.pagamento_id &&
          ['a_pagar', 'a_apagar', 'pendente'].includes(c.status_pagamento)
        );
        const vendedoresUnicos = new Set(pendentesConsorcio.map(c => c.vendedor_id || 'sem-vendedor'));
        setComissoesConsorcioPendentes(vendedoresUnicos.size);
      }).catch(() => {});
    }
  }, [user]);

  // Badge do Bate-Papo: mensagens recebidas ainda sem resposta, apenas das
  // conexões liberadas para o usuário (a autorização é aplicada no backend).
  // Recalcula periodicamente e ao voltar para a aba para o número cair assim
  // que o atendimento responde.
  useEffect(() => {
    if (!user?.empresa_id) return;
    const atualizarNaoLidas = () => {
      if (document.visibilityState === 'hidden') return;
      base44.functions.invoke('contarNaoLidasBatePapo', { empresa_id: user.empresa_id })
        .then(resp => {
          const total = resp?.data?.total;
          if (typeof total === 'number') setMensagensNaoLidas(total);
        }).catch(() => {});
    };
    atualizarNaoLidas();
    const intervalo = window.setInterval(atualizarNaoLidas, 60000);
    const aoVoltar = () => {
      if (document.visibilityState === 'visible') atualizarNaoLidas();
    };
    document.addEventListener('visibilitychange', aoVoltar);
    return () => {
      window.clearInterval(intervalo);
      document.removeEventListener('visibilitychange', aoVoltar);
    };
  }, [user]);

  useEffect(() => {
    if (!user) return;
    const agora = new Date().toISOString();
    const filtroAgenda = user.empresa_id ? { empresa_id: user.empresa_id } : {};
    // Perfis sem acesso total contam apenas os próprios compromissos
    if (!['master', 'super_admin', 'admin', 'gerente'].includes(user.perfil)) {
      filtroAgenda.$or = [{ usuario_id: user.auth_id }, { created_by_id: user.auth_id }];
    }
    base44.entities.Agenda.filter(filtroAgenda, {
      limit: 500,
      fields: ['status', 'inicio'],
    }).then(resposta => {
      const items = listaDe(resposta);
      const agendados = items.filter(a => a.status === 'agendado' || a.status === 'confirmado').length;
      const atrasados = items.filter(a =>
        (a.status === 'agendado' || a.status === 'confirmado') && a.inicio && a.inicio < agora
      ).length;
      setAgendaAgendados(agendados);
      setAgendaAtrasados(atrasados);
    }).catch(() => {});
  }, [user]);

  useEffect(() => {
    if (!user) return;
    const hoje = new Date().toLocaleDateString('fr-CA'); // YYYY-MM-DD local
    const filtro = user.empresa_id ? { empresa_id: user.empresa_id } : {};
    const isAdminPerfil = ['master', 'super_admin', 'admin'].includes(user.perfil);
    base44.entities.Tarefa.filter(filtro, {
      sort: '-created_date',
      limit: 500,
      fields: ['status', 'data_conclusao_prevista', 'responsavel_principal_id', 'responsaveis_ids', 'created_date'],
    }).then(resposta => {
      const tarefas = listaDe(resposta);
      const vencidas = tarefas.filter(t => {
        if (!t.data_conclusao_prevista || t.data_conclusao_prevista >= hoje) return false;
        if (t.status === 'concluido' || t.status === 'arquivado') return false;
        if (isAdminPerfil) return true;
        let responsaveisIds = [];
        try { responsaveisIds = t.responsaveis_ids ? JSON.parse(t.responsaveis_ids) : []; } catch {}
        return t.responsavel_principal_id === user.colaborador_id ||
               responsaveisIds.includes(user.colaborador_id);
      }).length;
      setTarefasVencidas(vencidas);

      // Tarefas novas: criadas após a última vez que o colaborador acessou a página de Tarefas
      if (user.colaborador_id) {
        const chave = `tarefas_ultima_visita_${user.colaborador_id}`;
        const ultimaVisita = localStorage.getItem(chave);
        const novas = tarefas.filter(t => {
          if (t.status === 'concluido' || t.status === 'arquivado') return false;
          // Se nunca visitou a página, conta todas as tarefas ativas atribuídas a ele
          if (ultimaVisita && (!t.created_date || t.created_date <= ultimaVisita)) return false;
          let responsaveisIds = [];
          try { responsaveisIds = t.responsaveis_ids ? JSON.parse(t.responsaveis_ids) : []; } catch {}
          return t.responsavel_principal_id === user.colaborador_id ||
                 responsaveisIds.includes(user.colaborador_id);
        }).length;
        setTarefasNovas(novas);
      }
    }).catch(console.error);
  }, [user]);

  // Fecha sidebar e menus ao mudar de página
  useEffect(() => {
    setSidebarOpen(false);
    setExpandedMenus({});
    setLogoUploaderOpen(false);
    setEditarPerfilOpen(false);
  }, [currentPageName]);

  const loadUser = async () => {
    try {
      const me = await base44.auth.me();

      if (!me) {
        setUser(null);
        return;
      }

      // Super admin: tenta buscar Colaborador para pegar empresa_id
      if (me.role === 'super_admin' || me.perfil === 'super_admin') {
        let colaboradorSA = null;
        try {
          const colabsSA = await base44.entities.Colaborador.filter({ user_id: me.id }, '-created_date');
          colaboradorSA = colabsSA.find(c => c.status === 'ativo') || colabsSA[0] || null;
        } catch {}

        setUser({
          ...me,
          auth_id: me.id,
          colaborador_id: colaboradorSA?.id || null,
          empresa_id: colaboradorSA?.empresa_id || null,
          perfil: 'super_admin',
          nome_perfil: colaboradorSA?.nome || me.full_name,
          foto_perfil: colaboradorSA?.foto_perfil || null,
          email: colaboradorSA?.email || me.email,
          menus_permitidos: [],
        });
        return;
      }

      // Para outros roles, buscar Colaborador
      // Buscar Colaborador sem filtro de status (pode estar inativo temporariamente)
      let colabs = await base44.entities.Colaborador.filter(
        { user_id: me.id },
        '-created_date'
      );

      if (!colabs || colabs.length === 0) {
        // Tentar criar Colaborador automaticamente
        try {
          const respCriar = await base44.functions.invoke('criarColaboradorPrimeiroLogin');
          if (respCriar.data.success) {
            colabs = [respCriar.data.colaborador];
          } else {
            throw new Error('Falha ao criar colaborador');
          }
        } catch (err) {
          console.error('Erro ao criar colaborador:', err);
          setUser(null);
          return;
        }
      }

      // Priorizar ativo, depois qualquer um válido
      const byEmpresa = colabs.find(c => c.empresa_id && c.empresa_id === me.empresa_id && c.status === 'ativo');
      const colab = byEmpresa || colabs.find(c => c.status === 'ativo') || colabs[0];

      // Se o colaborador tem perfil super_admin ou master, tratar sem empresa vinculada
      const isSuperPerfil = ['super_admin', 'master'].includes(colab.perfil);

      setUser({
          ...me,
          auth_id: me.id,
          colaborador_id: isSuperPerfil ? null : colab.id,
          empresa_id: isSuperPerfil ? null : (colab.empresa_id || null),
          perfil: colab.perfil || 'vendedor',
          nome_perfil: colab.nome || me.full_name || '',
          foto_perfil: colab.foto_perfil || null,
          email: colab.email || me.email || '',
          menus_permitidos: isSuperPerfil ? [] : (colab.menus_permitidos || []),
        });
    } catch (e) {
      console.error('Erro ao carregar usuário:', e);
      setUser(null);
    } finally {
      setLoadingUser(false);
    }
  };

  const loadLogo = async () => {
    try {
      const configs = await base44.entities.ConfiguracaoSistema.filter({ chave: 'logo_url' });
      if (configs.length > 0 && configs[0].valor) {
        setLogoUrl(configs[0].valor);
      }
    } catch (e) {
      console.log('No logo configured');
    }
  };

  const handleLogout = async () => {
    try {
      await base44.auth.logout('/');
    } catch (e) {
      console.error('Erro ao fazer logout:', e);
      // Força reload mesmo em caso de erro
      window.location.href = '/';
    }
  };

  const isAdmin = user?.perfil === 'master' || user?.perfil === 'super_admin' || user?.perfil === 'admin';
  const isGerente = user?.perfil === 'gerente';

  const ALL_ROLES = ['master', 'super_admin', 'admin', 'gerente', 'vendedor', 'colaborador', 'funcionario', 'colaborador_vendedor'];
  // Financeiro: itens de gestão ficam com admin; Adiantamentos e Comissões Pagas
  // também atendem vendedor e parceiro (cada um vê apenas os próprios registros).
  const PERFIS_FINANCEIRO_GESTAO = ['master', 'super_admin', 'admin'];
  const PERFIS_FINANCEIRO_COMISSOES = [...PERFIS_FINANCEIRO_GESTAO, 'vendedor', 'parceiro'];

  const menuItems = [
    { name: 'Dashboard', icon: LayoutDashboard, page: 'Dashboard', roles: [...ALL_ROLES, 'parceiro'] },
    { name: 'Bate - Papo', icon: MessageSquare, page: 'BatePapo', roles: ALL_ROLES },
    { name: 'Campanhas', icon: Megaphone, page: 'Campanhas', roles: ALL_ROLES },
    { name: 'Funil de Vendas', icon: TrendingUp, page: 'FunilVendas', roles: [...ALL_ROLES, 'parceiro'] },
    { 
      name: 'Empréstimos', 
      icon: FileText, 
      roles: [...ALL_ROLES, 'parceiro'],
      submenu: [
        { name: 'Nova Venda', page: 'NovaVendaConsignado' },
        { name: 'Propostas', page: 'VendasEmprestimos' },
        { name: 'Gerenciador de Assinaturas', page: 'GerenciadorAssinaturas' },
        { name: 'Propostas sem Vendedor', page: 'PropostasSemVendedor' },
      ]
    },
    { 
      name: 'Consórcio', 
      icon: ShoppingCart, 
      roles: [...ALL_ROLES, 'parceiro'],
      submenu: [
        { name: '+ Nova Venda', page: 'NovaVenda?tipo=consorcio' },
        { name: 'Propostas', page: 'Vendas' },
        { name: 'Planos Canopus', page: 'PlanosCanopus' },
        { name: 'Simulador', page: 'SimuladorEscolha' },
        { name: 'Simulador Inteligente', page: 'SimuladorInteligente' },
        { name: 'Grupos Ativos', page: 'GruposConsorcio' },
        { name: 'Resultado de Assembleia', page: 'HistoricoResultadoAssembleia' },
        { name: 'Oferta de Lance', page: 'OfertaLance' },
        { name: 'Cartas Contempladas', page: 'CartasContempladas' },
      ]
    },
    {
      name: 'Seguros',
      icon: Shield,
      roles: [...ALL_ROLES, 'parceiro'],
      submenu: [
        { name: 'Dashboard', page: 'DashboardSeguros' },
        { name: 'Propostas', page: 'Seguros' },
        { name: 'Renovações', page: 'RenovacoesSeguro' },
        { name: 'Cobrança', page: 'CobrancaSeguro' },
        { name: 'Configurações', page: 'ConfiguracaoSeguros' },
      ]
    },
    { 
      name: 'Financiamentos', 
      icon: Car, 
      roles: [...ALL_ROLES, 'parceiro'],
      submenu: [
        { name: 'Dashboard', page: 'FinanciamentoVeiculos?tab=dashboard' },
        { name: 'Propostas', page: 'FinanciamentoVeiculos?tab=propostas' },
        { name: 'Comissão', page: 'FinanciamentoVeiculos?tab=comissoes' },
        { name: 'Relatórios', page: 'FinanciamentoVeiculos?tab=relatorios' },
        { name: 'Configurações', page: 'FinanciamentoVeiculos?tab=configuracoes' },
      ]
    },

    { name: 'Tarefas', icon: CheckSquare, page: 'Tarefas', roles: ALL_ROLES },
    { name: 'Clientes', icon: Users, page: 'Clientes', roles: [...ALL_ROLES, 'parceiro'] },

    { name: 'Agenda', icon: Calendar, page: 'Agenda', roles: ALL_ROLES },
    { name: 'Contatos CRM', icon: Users, page: 'ContatosCRM', roles: ALL_ROLES },
    { 
      name: 'Financeiro', 
      icon: Wallet, 
      roles: PERFIS_FINANCEIRO_COMISSOES,
      submenu: [
        { name: 'Dashboard Financeiro', page: 'RelatoriosFinanceiros', roles: PERFIS_FINANCEIRO_GESTAO },
        { name: 'Rentabilidade', page: 'RentabilidadeComissoes', roles: PERFIS_FINANCEIRO_GESTAO },
        { name: 'Contas Bancárias', page: 'ContasBancarias', roles: PERFIS_FINANCEIRO_GESTAO },
        { name: 'Movimentações Financeiras', page: 'Transacoes', roles: PERFIS_FINANCEIRO_GESTAO },
        { name: 'Receber Comissão', page: 'ReceberComissao', roles: PERFIS_FINANCEIRO_GESTAO },
        { name: 'Comissões Recebidas', page: 'ComissoesRecebidas', roles: PERFIS_FINANCEIRO_GESTAO },
        { name: 'Comissões a Pagar (Consórcio)', page: 'ComissoesPagar', roles: PERFIS_FINANCEIRO_GESTAO },

        { name: 'Comissões a Pagar (Empréstimos)', page: 'ComissoesEmprestimos', roles: PERFIS_FINANCEIRO_GESTAO },
        { name: 'Adiantamentos', page: 'Adiantamentos', roles: PERFIS_FINANCEIRO_COMISSOES },
        { name: 'Comissões Pagas', page: 'Saques', roles: PERFIS_FINANCEIRO_COMISSOES },
      ]
    },
    { 
      name: 'Cadastros', 
      icon: Building2, 
      roles: ['master', 'super_admin', 'admin'],
      submenu: [
         { name: 'Empresas', page: 'Empresas' },
         { name: 'Filiais', page: 'Filiais' },
         { name: 'Centros de Custo', page: 'CentrosCusto' },
         { name: 'Convênios', page: 'Convenios' },
        { name: 'Bancos', page: 'Bancos' },
        { name: 'Administradoras', page: 'Administradoras' },
        { name: 'Empresas Parceiras', page: 'EmpresasParceiras' },
        { name: 'Status de Propostas', page: 'StatusPropostas' },
        { name: 'Tabela de Comissão Empresa', page: 'TabelasEmprestimo' },
        { name: 'Tabelas de Consórcio', page: 'TabelasConsorcio' },
        { name: 'Planos de Consórcio', page: 'PlanosConsorcio' },
        { name: 'Grupos Ativos', page: 'GruposConsorcio' },
        { name: 'Tipos de Empréstimo', page: 'TiposEmprestimo' },
        { name: 'Comissão Empresa (Empréstimos)', page: 'TabelasComissaoEmprestimo' },
        { name: 'Comissão Vendedor (Níveis)', page: 'TabelasComissaoVendedor' },
        { name: 'Importar Planos (Print)', page: 'ImportarPlanosPrint' },
      ]
    },
    { 
      name: 'Importação', 
      icon: Upload, 
      roles: ['master', 'super_admin', 'admin', 'gerente'],
      submenu: [
        { name: 'IMP. Propostas Empréstimo', page: 'ImportacaoProducao' },
        { name: 'IMP. Comissão Consórcio', page: 'ImportacaoComissao' },
        { name: 'IMP. Comissão Empréstimo', page: 'ImportacaoComissaoEmprestimo' },
        { name: 'Importar Planos', page: 'ImportacaoPlanos' },
        { name: 'Importar Resultado Assembleia', page: 'ImportarResultadoAssembleia' },
        { name: 'Histórico Geral', page: 'Importacao' },
      ]
    },
    { name: 'Meu Financeiro', icon: TrendingUp, page: 'MeuFinanceiro', roles: ['master', 'super_admin', 'admin', 'gerente', 'vendedor', 'colaborador', 'funcionario', 'colaborador_vendedor', 'parceiro'] },
    { name: 'Meus Dados', icon: UserCircle, page: 'MeusDados', roles: ['vendedor', 'gerente', 'colaborador', 'funcionario', 'colaborador_vendedor', 'parceiro'] },
    { name: 'Configurações', icon: Settings, page: 'Configuracoes', roles: ['master', 'super_admin', 'admin'] },
    { name: 'Agentes de IA', icon: Brain, page: 'AgentesIA', roles: ['master', 'super_admin', 'admin'] },
    { name: 'Robôs e Integrações', icon: Zap, page: 'RobosIntegracoes', roles: ['master', 'super_admin', 'admin'] },

    {
      name: 'Funcionários',
      icon: Users,
      roles: ['master', 'super_admin', 'admin'],
      submenu: [
        { name: 'Colaboradores', page: 'FuncionariosColaboradores' },
        { name: 'Folha Salarial', page: 'FolhaSalarial' },
        { name: 'Adiantamentos', page: 'AdiantamentosFuncionarios' },
        { name: 'Lançamento de Faltas', page: 'LancamentoFaltas' },
        { name: 'Relatórios', page: 'RelatorioFuncionarios' },
      ]
    },
    { name: 'Gestão de Usuários', icon: Building2, page: 'Empresas', roles: ['master', 'super_admin', 'admin'] },
  ];

  // Mapa de chave de permissão por nome do menu
  const menuPermissaoKey = {
    'Dashboard': 'dashboard',
    'Nova Venda': 'nova_venda',
    'Empréstimos': 'emprestimos',
    'Consórcio': 'consorcio',
    'Seguros': 'seguros',
    'Financiamento de Veículos': 'financiamento_veiculos',
    'Funil de Vendas': 'funil_vendas',
    'Tarefas': 'tarefas',
    'Clientes': 'clientes',
    'Cartas Contempladas': 'cartas_contempladas',
    'Agenda': 'agenda',
    'Bate - Papo': 'bate_papo',
    'Call Center': 'call_center',
    'Contatos CRM': 'contatos_crm',
    'Campanhas': 'campanhas',
    'JD Messenger (Central de conversas)': 'bate_papo',
    'Financeiro': 'financeiro',
    'Cadastros': 'cadastros',
    'Importação': 'importacao',
    'Comissões Pagas': 'saques',
    'Meu Financeiro': 'meu_financeiro',
    'Relatórios': 'relatorios',
    'Configurações': 'configuracoes',
    'Configuração WhatsApp': 'configuracao_whatsapp',
    'FinantoBank INSS': 'finanto_bank',
    'Financiamentos': 'financiamento_veiculos',
  };

  const menus_permitidos = user?.menus_permitidos || [];
  const temPermissoesCustomizadas = menus_permitidos.length > 0;

  // Verifica se uma chave de submenu está liberada (formato 'menuKey:page')
  const isSubmenuPermitido = (menuKey, subPage) => {
    if (!temPermissoesCustomizadas) return true;
    // Normaliza: remove query string (ex: 'NovaVenda?tipo=consorcio' → 'NovaVenda')
    const pageNormalizado = subPage.split('?')[0];
    const subKey = `${menuKey}:${pageNormalizado}`;
    return menus_permitidos.includes(subKey);
  };

  const userRole = user?.perfil || 'vendedor';
  const isAdminRole = ['master', 'super_admin', 'admin'].includes(userRole);

  // Menus de gestão são exclusivos de master/admin: nunca aparecem para o parceiro,
  // mesmo que exista uma permissão antiga salva no cadastro dele.
  const MENUS_EXCLUSIVOS_GESTAO = ['financeiro', 'cadastros', 'importacao', 'configuracoes', 'funcionarios'];

  const filteredMenuItems = menuItems.filter(item => {
    const key = menuPermissaoKey[item.name];
    // Menus de gestão ficam fora do perfil parceiro. Exceção: quando um submenu foi
    // liberado explicitamente para ele (ex.: Financeiro > Adiantamentos / Comissões Pagas).
    if (key === 'financeiro' && ['parceiro', 'vendedor'].includes(userRole)) {
      return CHAVES_FINANCEIRO_LIBERAVEIS.some(chave => menus_permitidos.includes(chave));
    }
    if (userRole === 'parceiro' && MENUS_EXCLUSIVOS_GESTAO.includes(key)) return false;
    // Menu liberado explicitamente nas permissões do usuário tem prioridade sobre o perfil
    const liberadoPorPermissao = key && temPermissoesCustomizadas && (
      item.submenu
        ? item.submenu.some(sub => isSubmenuPermitido(key, sub.page))
        : menus_permitidos.includes(key)
    );
    if (liberadoPorPermissao) return true;
    // Filtrar por role
    if (!item.roles.includes(userRole)) return false;
    // Admin/master/super_admin/gerente/vendedor nunca são bloqueados por permissões customizadas
    if (isAdminRole) return true;
    // Meu Financeiro e Meus Dados são sempre visíveis para parceiro
    if (userRole === 'parceiro' && (item.name === 'Meu Financeiro' || item.name === 'Meus Dados')) return true;
    // Se não há permissões customizadas, libera tudo
    if (!temPermissoesCustomizadas) return true;
    if (!key) return true;
    // Para menus com submenu: liberar se ao menos 1 submenu estiver permitido
    if (item.submenu) {
      return item.submenu.some(sub => isSubmenuPermitido(key, sub.page));
    }
    return menus_permitidos.includes(key);
  }).map(item => {
    if (!item.submenu) return item;
    const key = menuPermissaoKey[item.name];
    const submenu = item.submenu.filter(sub => {
      // Submenu com perfis próprios (ex.: Financeiro) respeita o perfil do usuário
      if (sub.roles && !sub.roles.includes(userRole)) return false;
      // Filtrar submenus pelas permissões individuais
      if (key && !isAdminRole && temPermissoesCustomizadas) {
        return isSubmenuPermitido(key, sub.page);
      }
      return true;
    });
    return { ...item, submenu };
  }).filter(item => !item.submenu || item.submenu.length > 0);

  const toggleSubmenu = (name) => {
    setExpandedMenus(prev => ({ ...prev, [name]: !prev[name] }));
  };

  // Loading inicial
  if (loadingUser) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-50 to-slate-100 flex items-center justify-center">
        <div className="text-center">
          <Loader2 className="w-12 h-12 animate-spin text-[#23BE84] mx-auto mb-4" />
          <p className="text-slate-600 font-medium">Carregando sistema...</p>
        </div>
      </div>
    );
  }



  return (
    <div className={cn("min-h-screen transition-colors", darkMode ? "bg-slate-900" : "bg-slate-50")}>
      <AntiTranslateGuard />
      <Toaster richColors position="top-right" />
      <style>{`
        :root {
          --primary: 180 84% 38%;
          --primary-foreground: 0 0% 100%;
        }
      `}</style>

      {/* Mobile Header — oculto no Bate-papo para ganhar espaço vertical no chat */}
      {currentPageName !== 'BatePapo' && (
      <header className="lg:hidden bg-[#10353C] text-white px-4 py-3 flex items-center justify-between sticky top-0 z-50">
        <button onClick={() => setSidebarOpen(true)} className="p-2">
          <Menu className="w-6 h-6" />
        </button>
        <h1 className="font-semibold text-lg">CRM Consórcio</h1>
        <div className="w-10" />
      </header>
      )}

      {/* Sidebar Overlay */}
      {sidebarOpen && (
        <div 
          className="fixed inset-0 bg-black/50 z-40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside className={cn(
        "fixed top-0 left-0 h-full w-72 bg-[#10353C] text-white z-50 transform transition-transform duration-300 lg:translate-x-0 flex flex-col",
        sidebarOpen ? "translate-x-0" : "-translate-x-full"
      )}>
        <div className="flex justify-end lg:hidden p-3 border-b border-white/10">
          <button onClick={() => setSidebarOpen(false)} className="p-1">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* User Info */}
        {user && (
          <div className="p-4 border-b border-white/10">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button className="w-full flex items-center gap-3 hover:bg-white/10 p-2 rounded-xl transition-colors">
                  {user.foto_perfil ? (
                    <img 
                      src={user.foto_perfil} 
                      alt="Foto" 
                      className="w-10 h-10 rounded-full object-cover border-2 border-white/20"
                    />
                  ) : (
                    <div className="w-10 h-10 bg-gradient-to-br from-blue-500 to-purple-600 rounded-full flex items-center justify-center text-white font-bold text-sm border-2 border-white/20">
                      {(user.nome_perfil || user.full_name)?.charAt(0).toUpperCase()}
                    </div>
                  )}
                  <div className="flex-1 min-w-0 text-left">
                    <p className="font-medium truncate">{user.nome_perfil || user.full_name}</p>
                    <p className="text-xs text-white/60 capitalize">{user.perfil === 'funcionario' ? 'Colaborador' : user.perfil === 'colaborador_vendedor' ? 'Colaborador/Vendedor' : (user.perfil || 'Vendedor')}</p>
                  </div>
                  <ChevronDown className="w-4 h-4" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-64">
                {/* Header do Menu */}
                <div className="px-3 py-2 border-b">
                  <div className="flex items-center gap-3">
                    {user.foto_perfil ? (
                      <img 
                        src={user.foto_perfil} 
                        alt="Foto" 
                        className="w-12 h-12 rounded-full object-cover border-2 border-slate-200"
                      />
                    ) : (
                      <div className="w-12 h-12 bg-gradient-to-br from-blue-500 to-purple-600 rounded-full flex items-center justify-center text-white font-bold text-lg">
                        {(user.nome_perfil || user.full_name)?.charAt(0).toUpperCase()}
                      </div>
                    )}
                    <div className="flex-1 min-w-0">
                      <p className="font-semibold truncate">{user.nome_perfil || user.full_name}</p>
                      <p className="text-xs text-slate-500 capitalize">{user.perfil === 'funcionario' ? 'Colaborador' : user.perfil === 'colaborador_vendedor' ? 'Colaborador/Vendedor' : user.perfil}</p>
                    </div>
                  </div>
                </div>

                {/* Opções do Menu */}
                <div className="py-1">
                  <DropdownMenuItem 
                    onSelect={(e) => {
                      e.preventDefault();
                      setEditarPerfilOpen(true);
                    }}
                  >
                    <Camera className="w-4 h-4 mr-2" />
                    Alterar Foto de Perfil
                  </DropdownMenuItem>

                  {(user.perfil === 'master' || user.perfil === 'super_admin' || user.perfil === 'admin') && (
                    <DropdownMenuItem 
                      onSelect={(e) => {
                        e.preventDefault();
                        setLogoUploaderOpen(true);
                      }}
                    >
                      <ImageIcon className="w-4 h-4 mr-2" />
                      Alterar Logo do Sistema
                    </DropdownMenuItem>
                  )}

                  {isAdmin && user?.empresa_id && (
                    <DropdownMenuItem 
                     onSelect={(e) => {
                       e.preventDefault();
                       setEditarNomeEmpresaOpen(true);
                     }}
                    >
                     <Edit3 className="w-4 h-4 mr-2" />
                     Dados da Empresa
                    </DropdownMenuItem>
                  )}

                  {user?.empresa_id && user.perfil !== 'parceiro' && (
                    <DropdownMenuItem
                      onSelect={(e) => {
                        e.preventDefault();
                        setLigacoesOpen(true);
                      }}
                    >
                      <Phone className="w-4 h-4 mr-2" />
                      Ligações
                    </DropdownMenuItem>
                  )}

                  <DropdownMenuItem 
                   onSelect={(e) => {
                     e.preventDefault();
                     toggleDarkMode();
                   }}
                  >
                   {darkMode ? <Sun className="w-4 h-4 mr-2" /> : <Moon className="w-4 h-4 mr-2" />}
                   {darkMode ? 'Modo Claro' : 'Modo Escuro'}
                  </DropdownMenuItem>
                  </div>
                  </DropdownMenuContent>
                  </DropdownMenu>
                  </div>
                  )}

        {/* Navigation */}
        <nav className="p-4 space-y-1 overflow-y-auto flex-1">
          {filteredMenuItems.map((item) => (
            <div key={item.page || item.name}>
              {item.submenu ? (
                        <>
                          <button
                            onClick={() => toggleSubmenu(item.name)}
                            className={cn(
                              "w-full flex items-center justify-between gap-3 px-4 py-3 rounded-xl transition-all",
                              "hover:bg-white/10"
                            )}
                          >
                            <div className="flex items-center gap-3">
                              <item.icon className="w-5 h-5" />
                              <span>{item.name}</span>
                            </div>
                            <ChevronDown className={cn(
                              "w-4 h-4 transition-transform",
                              expandedMenus[item.name] && "rotate-180"
                            )} />
                          </button>
                          {expandedMenus[item.name] && (
                            <div className="ml-6 mt-1 space-y-1">
                              {item.submenu.map((sub) => (
                                <button
                                  key={sub.page}
                                  onClick={() => {
                                    if (sub.page.includes('NovaVenda?tipo=consorcio')) {
                                      setNovaVendaConsorcioOpen(true);
                                    } else {
                                      window.location.href = createPageUrl(sub.page);
                                    }
                                    setSidebarOpen(false);
                                    setExpandedMenus({});
                                  }}
                                  className={cn(
                                    "w-full flex items-center gap-3 px-4 py-2.5 rounded-xl transition-all text-sm text-left",
                                    currentPageName === sub.page
                                      ? "bg-white/20 text-white"
                                      : "text-white/70 hover:bg-white/10 hover:text-white"
                                  )}
                                >
                                  <span className="flex-1">{sub.name}</span>
                                  {sub.page === 'ComissoesEmprestimos' && comissoesPendentes > 0 && (
                                    <span className="bg-red-500 text-white text-xs font-bold rounded-full px-2 py-0.5 min-w-[20px] text-center leading-tight">
                                      {comissoesPendentes}
                                    </span>
                                  )}
                                  {sub.page === 'ComissoesPagar' && comissoesConsorcioPendentes > 0 && (
                                    <span className="bg-red-500 text-white text-xs font-bold rounded-full px-2 py-0.5 min-w-[20px] text-center leading-tight">
                                      {comissoesConsorcioPendentes}
                                    </span>
                                  )}
                                </button>
                              ))}
                            </div>
                          )}
                        </>
                      ) : (
                <Link
                  to={createPageUrl(item.page)}
                  onClick={() => setSidebarOpen(false)}
                  className={cn(
                    "w-full flex items-center gap-3 px-4 py-3 rounded-xl transition-all",
                    currentPageName === item.page
                      ? "bg-white/20 text-white"
                      : "text-white/70 hover:bg-white/10 hover:text-white"
                  )}
                >
                  <item.icon className="w-5 h-5" />
                  <span className="flex-1">{item.name}</span>
                  {item.name === 'Bate - Papo' && mensagensNaoLidas > 0 && (
                    <span className="bg-red-500 text-white text-xs font-bold rounded-full px-2 py-0.5 min-w-[20px] text-center leading-tight">
                      {mensagensNaoLidas}
                    </span>
                  )}
                  {item.name === 'Tarefas' && tarefasNovas > 0 && (
                    <span className="bg-blue-500 text-white text-xs font-bold rounded-full px-2 py-0.5 min-w-[20px] text-center leading-tight mr-1" title="Novas tarefas atribuídas a você">
                      {tarefasNovas} nova{tarefasNovas > 1 ? 's' : ''}
                    </span>
                  )}
                  {item.name === 'Tarefas' && tarefasVencidas > 0 && (
                    <span className="bg-red-500 text-white text-xs font-bold rounded-full px-2 py-0.5 min-w-[20px] text-center leading-tight">
                      {tarefasVencidas}
                    </span>
                  )}
                  {item.name === 'Agenda' && agendaAgendados > 0 && (
                    <span className="bg-blue-500 text-white text-xs font-bold rounded-full px-2 py-0.5 min-w-[20px] text-center leading-tight mr-1" title="Compromissos agendados">
                      {agendaAgendados}
                    </span>
                  )}
                  {item.name === 'Agenda' && agendaAtrasados > 0 && (
                    <span className="bg-red-500 text-white text-xs font-bold rounded-full px-2 py-0.5 min-w-[20px] text-center leading-tight" title="Compromissos atrasados">
                      {agendaAtrasados}
                    </span>
                  )}
                </Link>
              )}
            </div>
          ))}
        </nav>

        {/* Botão Sair */}
        <div className="p-4 border-t border-white/10 flex-shrink-0">
          <button
            onClick={handleLogout}
            className="w-full flex items-center gap-3 px-4 py-3 rounded-xl transition-all text-red-400 hover:bg-red-500/10 hover:text-red-300"
          >
            <LogOut className="w-5 h-5" />
            <span>Sair</span>
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className={cn("lg:ml-72 min-h-screen", darkMode && "bg-slate-900")}>
        <div className="p-4 lg:p-8">
          <ErrorBoundary>
            {['parceiro', 'vendedor'].includes(userRole)
              && menuItems.find(item => item.name === 'Financeiro')?.submenu.some(sub => sub.page === currentPageName)
              && !(CHAVES_FINANCEIRO_LIBERAVEIS.includes('financeiro:' + currentPageName)
                && menus_permitidos.includes('financeiro:' + currentPageName))
              ? <p>Acesso restrito. Solicite a liberação ao administrador.</p>
              : children}
          </ErrorBoundary>
        </div>
      </main>

      {/* Logo Uploader Modal */}
      <LogoUploader 
        open={logoUploaderOpen} 
        onOpenChange={setLogoUploaderOpen}
        onSuccess={(url) => {
          setLogoUrl(url);
          loadLogo();
        }}
      />

      {/* Editar Perfil Modal */}
      <EditarPerfilModal
        open={editarPerfilOpen}
        onOpenChange={setEditarPerfilOpen}
        user={user}
        onSuccess={loadUser}
      />

      {/* Editar Nome Empresa Modal */}
      <EditarNomeEmpresaModal
        open={editarNomeEmpresaOpen}
        onOpenChange={setEditarNomeEmpresaOpen}
        empresaId={user?.empresa_id}
        onSuccess={loadUser}
      />

      {/* Recebimento de ligações (menu do perfil) */}
      {user?.empresa_id && user.perfil !== 'parceiro' && (
        <ConfiguracaoRecebimentoLigacoes
          user={user}
          open={ligacoesOpen}
          onOpenChange={setLigacoesOpen}
        />
      )}

      {/* Alertas de Tarefas */}
      {user && user.perfil !== 'parceiro' && (
        <AlertasTarefasPopup
          user={user}
          onAbrirTarefa={(tarefaId) => {
            window.location.href = `/Tarefas?tarefa_id=${tarefaId}`;
          }}
        />
      )}

      {/* Alertas de Tarefas Atrasadas */}
      {user && user.perfil !== 'parceiro' && <AlertasTarefasAtrasadas user={user} />}

      {/* Central de atendimento: espera > 5 min e revisão de 1 hora — visível apenas no Bate-Papo */}
      {user?.empresa_id && user.perfil !== 'parceiro' && currentPageName === 'BatePapo' && (
        <CentralAtendimento user={user} />
      )}

      {user?.empresa_id && user.perfil !== 'parceiro' && <PopupChamadaRecebida user={user}/>}

      {/* Monitor de campanhas permanece ativo em todas as áreas do CRM */}
      {user?.empresa_id && user.perfil !== 'parceiro' && <CampanhaMonitorGlobal empresaId={user.empresa_id} />}

      {/* Chat flutuante do WhatsApp — disponível em todo o sistema (exceto no Bate-Papo, onde é redundante) */}
      {user?.empresa_id && user.perfil !== 'parceiro' && currentPageName !== 'BatePapo' && currentPageName !== 'MeuFinanceiro' && (
        <ChatFlutuante empresaId={user.empresa_id} user={user} defaultMinimized={true} />
      )}

      {/* Nova Venda Consórcio Modal */}
      <VendaForm
        open={novaVendaConsorcioOpen}
        onOpenChange={setNovaVendaConsorcioOpen}
        venda={null}
        onSubmit={async (formData) => {
          const empresaId = formData.empresa_id || user?.empresa_id;
          if (!empresaId) {
            toast.error('Empresa não encontrada. Verifique seu cadastro.');
            return;
          }
          try {
            const vendaData = {
              ...formData,
              empresa_id: empresaId,
              prazo: Number(formData.prazo || 0),
              valorCredito: parseFloat(formData.valorCredito) || 0,
              taxaAdministracao: parseFloat(formData.taxaAdministracao) || 0,
              status: !formData.cota || formData.cota.trim() === '' ? 'pendente' : (formData.status || 'ativa'),
            };
            await base44.entities.Venda.create(vendaData);
            toast.success('Venda cadastrada com sucesso!');
            setNovaVendaConsorcioOpen(false);
            window.location.href = createPageUrl('Vendas');
          } catch (err) {
            console.error('Erro ao salvar venda:', err);
            toast.error('Erro ao salvar venda: ' + (err.message || 'Erro desconhecido'));
          }
        }}
        isLoading={false}
        currentUser={user}
        empresaIdPadrao={user?.empresa_id}
        oportunidade={null}
      />
      </div>
      );
      }